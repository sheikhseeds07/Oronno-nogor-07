create or replace function public.dispatch_landing_purchase(p_intent_id uuid, p_order_id uuid)
returns boolean
language plpgsql
security definer
set search_path to 'pg_catalog'
as $function$
declare
  v_order_id uuid;
  v_source text;
begin
  select i.final_order_id, o.source::text
    into v_order_id, v_source
  from public.landing_checkout_intents i
  left join public.orders o on o.id = i.final_order_id
  where i.id = p_intent_id
    and i.state = 'finalized';

  if v_order_id is null or v_order_id <> p_order_id or v_source <> 'web' then
    return false;
  end if;

  -- Send Meta Purchase for every finalized valid web order, regardless
  -- of whether marketing attribution is known. TikTok remains independent.
  perform public.send_timer_landing_purchase(p_intent_id);
  perform public.send_timer_tiktok_purchase(p_intent_id);
  return true;
end;
$function$;
