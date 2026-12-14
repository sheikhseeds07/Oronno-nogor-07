-- Preserve Facebook Purchase events from timer-finalized landing orders when
-- pg_net cannot enqueue the immediate Meta request.
create or replace function public.send_timer_landing_purchase(p_intent_id uuid)
returns void
language plpgsql
security definer
set search_path = 'pg_catalog','extensions'
as $function$
declare
  i record;
  o record;
  v_ph text;
  v_items jsonb;
  v_body jsonb;
  v_dispatched boolean := false;
begin
  select * into i
  from public.landing_checkout_intents
  where id=p_intent_id;

  if i.final_order_id is null then return; end if;

  select id,total,customer_phone,customer_name,district,thana,client_ip,source,marketing_source,
         originated_from_import,originated_from_incomplete
    into o
  from public.orders
  where id=i.final_order_id;

  if o.id is null
     or coalesce(o.source::text,'')<>'web'
     or o.marketing_source<>'facebook_ads'
     or coalesce(o.originated_from_import,false)
     or coalesce(o.originated_from_incomplete,false) then
    return;
  end if;

  v_ph:=regexp_replace(coalesce(o.customer_phone,''),'\D','','g');
  if v_ph<>'' and v_ph not like '880%' then
    v_ph:=regexp_replace(v_ph,'^0','880');
  end if;

  select coalesce(
    jsonb_agg(jsonb_build_object(
      'id',coalesce(product_id::text,'landing-item'),
      'quantity',quantity,
      'item_price',price
    )),
    '[]'::jsonb
  )
  into v_items
  from public.order_items
  where order_id=o.id;

  v_body:=jsonb_build_object(
    'data',
    jsonb_build_array(
      jsonb_strip_nulls(
        jsonb_build_object(
          'event_name','Purchase',
          'event_time',extract(epoch from now())::bigint,
          'event_id',o.id::text,
          'action_source','website',
          'event_source_url',nullif(i.source_url,''),
          'user_data',jsonb_strip_nulls(
            jsonb_build_object(
              'ph',case when v_ph<>'' then jsonb_build_array(encode(digest(v_ph,'sha256'),'hex')) end,
              'external_id',jsonb_build_array(
                encode(digest(coalesce(nullif(v_ph,''),o.id::text),'sha256'),'hex'),
                encode(digest(o.id::text,'sha256'),'hex')
              ),
              'fn',case when nullif(trim(o.customer_name),'') is not null
                then jsonb_build_array(encode(digest(lower(split_part(trim(o.customer_name),' ',1)),'sha256'),'hex'))
              end,
              'country',jsonb_build_array(encode(digest('bd','sha256'),'hex')),
              'fbp',nullif(i.fbp,''),
              'fbc',nullif(i.fbc,''),
              'client_user_agent',nullif(i.user_agent,''),
              'client_ip_address',nullif(o.client_ip::text,'')
            )
          ),
          'custom_data',jsonb_build_object(
            'currency','BDT',
            'value',coalesce(o.total,0),
            'order_id',o.id::text,
            'contents',v_items,
            'content_type','product'
          )
        )
      )
    )
  );

  v_dispatched:=public.dispatch_meta_capi_event(v_body);
  if not coalesce(v_dispatched,false) then
    perform public.queue_meta_capi_purchase(o.id::text,v_body);
  end if;
exception when others then
  if v_body is not null and o.id is not null then
    perform public.queue_meta_capi_purchase(o.id::text,v_body);
  end if;
  raise warning 'timer Meta Purchase dispatch failed; queued for retry: %',sqlerrm;
end;
$function$;
