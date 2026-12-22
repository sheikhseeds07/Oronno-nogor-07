-- Enforce Meta Purchase attribution at the database boundary.
-- A source label alone is not sufficient: require fresh Facebook click evidence.
create or replace function public.is_verified_meta_paid_click(p_event jsonb)
returns boolean
language plpgsql
immutable
set search_path = pg_catalog
as $fn$
declare
  v_url text := coalesce(p_event->>'event_source_url','');
  v_fbc text := coalesce(p_event->'user_data'->>'fbc','');
  v_fbclid text;
  v_click_ms bigint;
  v_now_ms bigint := (extract(epoch from now()) * 1000)::bigint;
  v_utm_source text;
  v_utm_medium text;
begin
  if v_url = '' then return false; end if;

  v_fbclid := substring(v_url from '[?&]fbclid=([^&#]+)');
  if v_fbclid is not null and v_fbc ~ '^fb\.1\.[0-9]{10,13}\.' then
    v_click_ms := split_part(v_fbc,'.',3)::bigint;
    if right(v_fbc, length(v_fbclid) + 1) = '.' || v_fbclid
       and v_click_ms <= v_now_ms
       and v_click_ms >= v_now_ms - 7 * 24 * 60 * 60 * 1000 then
      return true;
    end if;
  end if;

  v_utm_source := lower(coalesce(substring(v_url from '[?&]utm_source=([^&#]+)'), ''));
  v_utm_medium := lower(coalesce(substring(v_url from '[?&]utm_medium=([^&#]+)'), ''));
  return v_utm_source in ('facebook','facebook_ads','meta','meta_ads','instagram','instagram_ads','fb','ig')
     and v_utm_medium in ('paid','cpc','ppc','paid_social','paidsocial','ads','paid-social');
end;
$fn$;

create or replace function public.dispatch_meta_capi_event(p_body jsonb)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public, extensions
as $fn$
declare
  v_pixel_id text;
  v_access_token text;
  v_request_id bigint;
  v_event jsonb;
  v_event_id text;
  v_is_purchase boolean := false;
  v_claimed boolean := false;
begin
  if p_body is null or jsonb_typeof(p_body) <> 'object' then
    raise exception 'Invalid Meta CAPI body';
  end if;

  v_event := p_body->'data'->0;
  if public.is_blocked_meta_source_url(v_event->>'event_source_url') then return false; end if;
  v_is_purchase := coalesce(v_event->>'event_name' = 'Purchase', false);

  if v_is_purchase then
    v_event_id := nullif(trim(v_event->>'event_id'), '');
    if v_event_id is null or v_event_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then
      return false;
    end if;

    if not public.is_verified_meta_paid_click(v_event) then return false; end if;

    if not exists (
      select 1
      from public.orders o
      where o.id = v_event_id::uuid
        and o.source::text = 'web'
        and o.marketing_source = 'facebook_ads'
        and coalesce(o.originated_from_import, false) is false
        and coalesce(o.originated_from_incomplete, false) is false
        and coalesce(o.total, 0) > 0
        and exists (select 1 from public.order_items oi where oi.order_id = o.id)
    ) then
      return false;
    end if;

    insert into public.meta_capi_purchase_dispatches(event_id)
    values (v_event_id)
    on conflict (event_id) do nothing;

    v_claimed := found;
    if not v_claimed then return true; end if;
  end if;

  select nullif(trim(config->>'pixel_id'), ''), nullif(trim(config->>'access_token'), '')
    into v_pixel_id, v_access_token
  from public.integrations
  where name = 'facebook_capi' and is_active = true
  limit 1;

  if v_pixel_id is null or v_access_token is null then
    if v_claimed then delete from public.meta_capi_purchase_dispatches where event_id = v_event_id; end if;
    return false;
  end if;

  select net.http_post(
    url := 'https://graph.facebook.com/v23.0/' || v_pixel_id || '/events?access_token=' || v_access_token,
    headers := jsonb_build_object('Content-Type', 'application/json'),
    body := p_body,
    timeout_milliseconds := 15000
  ) into v_request_id;

  if v_claimed then
    update public.meta_capi_purchase_dispatches set request_id = v_request_id where event_id = v_event_id;
  end if;

  if v_request_id is null then
    if v_claimed then delete from public.meta_capi_purchase_dispatches where event_id = v_event_id; end if;
    return false;
  end if;

  return true;
exception when others then
  if v_claimed then delete from public.meta_capi_purchase_dispatches where event_id = v_event_id; end if;
  raise warning 'Meta CAPI dispatch failed: %', SQLERRM;
  return false;
end;
$fn$;

create or replace function public.queue_meta_capi_purchase(p_event_id text, p_body jsonb)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $fn$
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

  if public.is_blocked_meta_source_url(p_body->'data'->0->>'event_source_url')
     or not public.is_verified_meta_paid_click(p_body->'data'->0) then
    return false;
  end if;

  if not exists (
    select 1 from public.orders o
    where o.id = p_event_id::uuid
      and o.source::text = 'web'
      and o.marketing_source = 'facebook_ads'
      and coalesce(o.originated_from_import,false) is false
      and coalesce(o.originated_from_incomplete,false) is false
      and coalesce(o.total,0) > 0
      and exists (select 1 from public.order_items oi where oi.order_id=o.id)
  ) then
    return false;
  end if;

  insert into public.meta_capi_purchase_outbox(event_id,payload)
  values (p_event_id,p_body)
  on conflict (event_id) do nothing;
  return true;
exception when others then
  return false;
end;
$fn$;

revoke all on function public.is_verified_meta_paid_click(jsonb) from public;
grant execute on function public.is_verified_meta_paid_click(jsonb) to service_role;
