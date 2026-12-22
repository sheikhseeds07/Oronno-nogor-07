-- Meta Purchase test-session support with production-safe gates.
-- Only a first-party website URL explicitly marked meta_test=1 AND a saved
-- server-side test_event_code can bypass paid-click attribution for testing.
create or replace function public.is_meta_test_source_url(p_url text)
returns boolean
language sql
immutable
set search_path = pg_catalog
as $fn$
  select coalesce(
    lower(coalesce(p_url,'')) ~ '^https?://(www\.)?(sheikhseeds\.com|oronnonogor\.com)(:[0-9]+)?/[^#]*[?&]meta_test=1(&|#|$)',
    false
  );
$fn$;

revoke all on function public.is_meta_test_source_url(text) from public;
grant execute on function public.is_meta_test_source_url(text) to service_role;

-- Patch the existing dispatcher without changing its request-lock / retry semantics.
do $migration$
declare
  v_def text;
  v_old text;
  v_new text;
begin
  select pg_get_functiondef('public.dispatch_meta_capi_event(jsonb)'::regprocedure)
    into v_def;

  v_old := '  v_response jsonb;';
  v_new := v_old || E'\n  v_body jsonb;\n  v_test_mode boolean := false;\n  v_test_code text;';
  if position(v_old in v_def) = 0 then
    raise exception 'Meta CAPI dispatcher declaration anchor not found';
  end if;
  v_def := replace(v_def, v_old, v_new);

  v_old := E'  v_event := p_body->''data''->0;\n  if public.is_blocked_meta_source_url(v_event->>''event_source_url'') then return false; end if;';
  v_new := E'  v_event := p_body->''data''->0;\n  v_body := p_body - ''test_event_code'';\n  select nullif(trim(config->>''test_event_code''), '''')\n    into v_test_code\n  from public.integrations\n  where name = ''facebook_capi'' and is_active = true\n  limit 1;\n  v_test_mode := public.is_meta_test_source_url(v_event->>''event_source_url'') and v_test_code is not null;\n  if v_test_mode then\n    v_body := v_body || jsonb_build_object(''test_event_code'', v_test_code);\n  end if;\n  if public.is_blocked_meta_source_url(v_event->>''event_source_url'') then return false; end if;';
  if position(v_old in v_def) = 0 then
    raise exception 'Meta CAPI dispatcher source URL anchor not found';
  end if;
  v_def := replace(v_def, v_old, v_new);

  v_old := '    if not public.is_verified_meta_paid_click(v_event) then return false; end if;';
  v_new := '    if not v_test_mode and not public.is_verified_meta_paid_click(v_event) then return false; end if;';
  if position(v_old in v_def) = 0 then
    raise exception 'Meta CAPI paid-click gate anchor not found';
  end if;
  v_def := replace(v_def, v_old, v_new);

  v_old := '        and o.marketing_source = ''facebook_ads''';
  v_new := '        and (v_test_mode or o.marketing_source = ''facebook_ads'')';
  if position(v_old in v_def) = 0 then
    raise exception 'Meta CAPI marketing-source gate anchor not found';
  end if;
  v_def := replace(v_def, v_old, v_new);

  v_old := '    body := p_body,';
  v_new := '    body := v_body,';
  if position(v_old in v_def) = 0 then
    raise exception 'Meta CAPI request body anchor not found';
  end if;
  v_def := replace(v_def, v_old, v_new);

  execute v_def;
end
$migration$;

-- Queue validation mirrors the same strict rule. Test mode never comes from
-- browser-supplied test_event_code; the code is loaded from the active integration.
create or replace function public.queue_meta_capi_purchase(p_event_id text, p_body jsonb)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $fn$
declare
  v_body jsonb := p_body - 'test_event_code';
  v_test_code text;
  v_test_mode boolean := false;
begin
  if nullif(trim(p_event_id), '') is null
     or p_event_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
     or p_body is null
     or jsonb_typeof(p_body) <> 'object'
     or jsonb_typeof(p_body->'data') <> 'array'
     or jsonb_array_length(p_body->'data') <> 1
     or p_body->'data'->0->>'event_name' <> 'Purchase'
     or p_body->'data'->0->>'event_id' is distinct from p_event_id then
    return false;
  end if;

  select nullif(trim(config->>'test_event_code'), '')
    into v_test_code
  from public.integrations
  where name = 'facebook_capi' and is_active = true
  limit 1;

  v_test_mode := public.is_meta_test_source_url(p_body->'data'->0->>'event_source_url')
                 and v_test_code is not null;
  if v_test_mode then
    v_body := v_body || jsonb_build_object('test_event_code', v_test_code);
  end if;

  if public.is_blocked_meta_source_url(p_body->'data'->0->>'event_source_url')
     or (not v_test_mode and not public.is_verified_meta_paid_click(p_body->'data'->0)) then
    return false;
  end if;

  if not exists (
    select 1 from public.orders o
    where o.id = p_event_id::uuid
      and o.source::text = 'web'
      and (v_test_mode or o.marketing_source = 'facebook_ads')
      and coalesce(o.originated_from_import, false) is false
      and coalesce(o.originated_from_incomplete, false) is false
      and coalesce(o.total, 0) > 0
      and exists (select 1 from public.order_items oi where oi.order_id = o.id)
  ) then
    return false;
  end if;

  insert into public.meta_capi_purchase_outbox(event_id, payload)
  values (p_event_id, v_body)
  on conflict (event_id) do nothing;
  return true;
exception when others then
  return false;
end;
$fn$;

revoke all on function public.queue_meta_capi_purchase(text, jsonb) from public;
grant execute on function public.queue_meta_capi_purchase(text, jsonb) to service_role;
