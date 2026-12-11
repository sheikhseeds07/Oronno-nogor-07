-- Ensure every server-side Meta Purchase is dispatched at most once per order.
-- Browser Pixel still sends its Purchase with the same order UUID as eventID,
-- allowing Meta to deduplicate the Browser + Server pair into one Purchase.
create table if not exists public.meta_capi_purchase_dispatches (
  event_id text primary key,
  created_at timestamptz not null default now(),
  request_id bigint
);
alter table public.meta_capi_purchase_dispatches enable row level security;
revoke all on public.meta_capi_purchase_dispatches from public, anon, authenticated;

create or replace function public.dispatch_meta_capi_event(p_body jsonb)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public, extensions
as $function$
declare
  v_pixel_id text;
  v_access_token text;
  v_request_id bigint;
  v_body jsonb := p_body;
  v_test_code text;
  v_event jsonb;
  v_event_id text;
  v_is_purchase boolean := false;
  v_claimed boolean := false;
begin
  if p_body is null or jsonb_typeof(p_body) <> 'object' then
    raise exception 'Invalid Meta CAPI body';
  end if;

  v_event := p_body->'data'->0;
  v_is_purchase := coalesce(v_event->>'event_name' = 'Purchase', false);
  if v_is_purchase then
    v_event_id := nullif(trim(v_event->>'event_id'), '');
    if v_event_id is null then
      raise exception 'Purchase event_id is required';
    end if;
    insert into public.meta_capi_purchase_dispatches(event_id)
    values (v_event_id)
    on conflict (event_id) do nothing;
    v_claimed := found;
    if not v_claimed then
      return true;
    end if;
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

  v_test_code := coalesce(
    nullif(trim((select config->>'test_event_code' from public.integrations where name='facebook_capi' and is_active=true limit 1)), ''),
    nullif(trim((select config->>'testEventCode' from public.integrations where name='facebook_capi' and is_active=true limit 1)), '')
  );
  if v_test_code is not null then
    v_body := v_body || jsonb_build_object('test_event_code', v_test_code);
  end if;

  select net.http_post(
    url := 'https://graph.facebook.com/v23.0/' || v_pixel_id || '/events?access_token=' || v_access_token,
    headers := jsonb_build_object('Content-Type','application/json'),
    body := v_body,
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
  return true;
exception when others then
  if v_claimed then
    delete from public.meta_capi_purchase_dispatches where event_id = v_event_id;
  end if;
  raise warning 'Meta CAPI dispatch failed: %', sqlerrm;
  return false;
end;
$function$;
