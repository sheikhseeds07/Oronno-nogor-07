-- Harden the Meta Purchase retry queue against duplicate re-enqueue attempts.
-- Keep the first payload/retry schedule for an event_id and require the payload
-- event_id to match the queue key before accepting it.
create or replace function public.queue_meta_capi_purchase(p_event_id text, p_body jsonb)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
begin
  if nullif(trim(p_event_id), '') is null then
    return false;
  end if;

  if p_body is null
     or jsonb_typeof(p_body) <> 'object'
     or jsonb_typeof(p_body->'data') <> 'array'
     or jsonb_array_length(p_body->'data') <> 1
     or p_body->'data'->0->>'event_name' <> 'Purchase'
     or p_body->'data'->0->>'event_id' is distinct from p_event_id then
    return false;
  end if;

  insert into public.meta_capi_purchase_outbox(event_id, payload)
  values (p_event_id, p_body)
  on conflict (event_id) do nothing;

  return true;
exception when others then
  return false;
end;
$function$;

revoke all on function public.queue_meta_capi_purchase(text,jsonb) from public, anon, authenticated;
grant execute on function public.queue_meta_capi_purchase(text,jsonb) to service_role;
