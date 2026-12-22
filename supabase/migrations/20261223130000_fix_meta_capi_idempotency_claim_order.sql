-- Keep non-Purchase CAPI idempotency claims after all validation/config checks.
-- This prevents a temporary missing integration configuration from permanently
-- suppressing a retry for the same event_id.
do $body$
declare
  v_def text;
  v_old text;
  v_new text;
begin
  select pg_get_functiondef('public.dispatch_meta_capi_event(jsonb)'::regprocedure) into v_def;

  v_old := $old$
  -- Idempotency for every non-Purchase CAPI event. The browser and server
  -- retain the same event_id; duplicate server retries are acknowledged but
  -- never sent to Meta twice.
  if not v_is_purchase then
    insert into public.meta_capi_event_dispatches(event_name, event_id)
    values (v_event_name, nullif(trim(v_event->>'event_id'), ''))
    on conflict (event_name, event_id) do nothing;
    v_generic_claimed := found;
    if not v_generic_claimed then return true; end if;
    delete from public.meta_capi_event_dispatches
      where created_at < now() - interval '30 days';
  end if;

$old$;
  v_new := $new$
  if not v_is_purchase and nullif(trim(v_event->>'event_id'), '') is null then
    return false;
  end if;

$new$;
  if position(v_old in v_def) = 0 then raise exception 'Generic idempotency block not found'; end if;
  v_def := replace(v_def, v_old, v_new);

  v_old := $old$
  select net.http_post(
    url := 'https://graph.facebook.com/v23.0/' || v_pixel_id || '/events?access_token=' || v_access_token,
$old$;
  v_new := $new$
  -- Claim only after validation/config checks pass; failed config must not poison retries.
  if not v_is_purchase then
    insert into public.meta_capi_event_dispatches(event_name, event_id)
    values (v_event_name, nullif(trim(v_event->>'event_id'), ''))
    on conflict (event_name, event_id) do nothing;
    v_generic_claimed := found;
    if not v_generic_claimed then return true; end if;
    delete from public.meta_capi_event_dispatches
      where created_at < now() - interval '30 days';
  end if;

  select net.http_post(
    url := 'https://graph.facebook.com/v23.0/' || v_pixel_id || '/events?access_token=' || v_access_token,
$new$;
  if position(v_old in v_def) = 0 then raise exception 'HTTP dispatch anchor not found'; end if;
  v_def := replace(v_def, v_old, v_new);
  execute v_def;
end
$body$;
