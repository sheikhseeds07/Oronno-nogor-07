-- Confirm Meta's asynchronous Graph API response before marking a Purchase delivered.
-- Purchase requests stay in the durable outbox until Meta reports events_received >= 1.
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
  v_existing_request_id bigint;
  v_dispatch_created_at timestamptz;
  v_status_code integer;
  v_timed_out boolean;
  v_response jsonb;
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

    -- The order may have been deleted after successful placement. Its immutable
    -- Purchase payload is already in the service-only outbox, so that remains valid.
    if not exists (
      select 1 from public.orders o
      where o.id = v_event_id::uuid
        and o.source::text = 'web'
        and o.marketing_source = 'facebook_ads'
        and coalesce(o.originated_from_import, false) is false
        and coalesce(o.originated_from_incomplete, false) is false
        and coalesce(o.total, 0) > 0
        and exists (select 1 from public.order_items oi where oi.order_id = o.id)
    ) and not exists (
      select 1 from public.meta_capi_purchase_outbox q where q.event_id = v_event_id
    ) then
      return false;
    end if;

    -- If a previous asynchronous request exists, only treat it as delivered
    -- after Meta confirms that at least one event was received.
    select d.request_id, d.created_at
      into v_existing_request_id, v_dispatch_created_at
    from public.meta_capi_purchase_dispatches d
    where d.event_id = v_event_id
    for update;

    if found then
      if v_existing_request_id is not null then
        select r.status_code, r.timed_out, r.content::jsonb
          into v_status_code, v_timed_out, v_response
        from net._http_response r
        where r.id = v_existing_request_id;

        if found then
          if coalesce(v_timed_out, false) is false
             and v_status_code between 200 and 299
             and coalesce(v_response->>'events_received', '') ~ '^[1-9][0-9]*$' then
            return true;
          end if;
          -- Meta returned an error or zero accepted events: allow a retry.
          delete from public.meta_capi_purchase_dispatches where event_id = v_event_id;
        elsif v_dispatch_created_at < now() - interval '10 minutes' then
          -- pg_net response rows are retained for a limited time. Re-send an
          -- unconfirmed request after a grace period; Meta deduplicates by event_id.
          delete from public.meta_capi_purchase_dispatches where event_id = v_event_id;
        else
          return false; -- still waiting for the asynchronous response
        end if;
      else
        return false;
      end if;
    end if;

    insert into public.meta_capi_purchase_dispatches(event_id)
    values (v_event_id)
    on conflict (event_id) do nothing;
    v_claimed := found;
    if not v_claimed then return false; end if;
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
    update public.meta_capi_purchase_dispatches
       set request_id = v_request_id
     where event_id = v_event_id;
  end if;

  if v_request_id is null then
    if v_claimed then delete from public.meta_capi_purchase_dispatches where event_id = v_event_id; end if;
    return false;
  end if;

  -- pg_net is asynchronous: request queued is not the same as Meta accepted it.
  -- Return false for Purchase so callers retain it in the durable outbox.
  if v_is_purchase then return false; end if;
  return true;
exception when others then
  if v_claimed then delete from public.meta_capi_purchase_dispatches where event_id = v_event_id; end if;
  raise warning 'Meta CAPI dispatch failed: %', SQLERRM;
  return false;
end;
$fn$;

-- Keep pending Purchase payloads until the asynchronous Meta response is confirmed.
create or replace function public.retry_meta_capi_purchase_outbox()
returns integer
language plpgsql
security definer
set search_path = public, extensions
as $fn$
declare
  r record;
  v_ok boolean;
  v_count integer := 0;
begin
  for r in
    select id, event_id, payload
    from public.meta_capi_purchase_outbox
    where sent_at is null and next_attempt_at <= now()
    order by next_attempt_at, id
    limit 20
    for update skip locked
  loop
    v_ok := public.dispatch_meta_capi_event(r.payload);
    if v_ok then
      update public.meta_capi_purchase_outbox
        set sent_at = now(), last_error = null
        where id = r.id;
      delete from public.meta_capi_purchase_outbox where id = r.id;
      v_count := v_count + 1;
    else
      update public.meta_capi_purchase_outbox
        set attempts = attempts + 1,
            next_attempt_at = now() + interval '1 minute',
            last_error = 'Waiting for Meta acceptance or retrying failed delivery'
        where id = r.id;
    end if;
  end loop;
  return v_count;
exception when others then
  raise warning 'Meta Purchase outbox retry failed: %', sqlerrm;
  return v_count;
end;
$fn$;

revoke all on function public.dispatch_meta_capi_event(jsonb) from public, anon, authenticated;
grant execute on function public.dispatch_meta_capi_event(jsonb) to service_role;
revoke all on function public.retry_meta_capi_purchase_outbox() from public, anon, authenticated;
grant execute on function public.retry_meta_capi_purchase_outbox() to service_role;
