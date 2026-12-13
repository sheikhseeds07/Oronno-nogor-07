-- Purchase events are routed only to the paid network recorded on a real web order.
-- Browser and server events keep the same order UUID for platform deduplication.

CREATE OR REPLACE FUNCTION public.dispatch_meta_capi_event(p_body jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'extensions'
AS $function$
DECLARE
  v_pixel_id text; v_access_token text; v_request_id bigint;
  v_body jsonb := p_body; v_test_code text; v_event jsonb;
  v_event_id text; v_is_purchase boolean := false; v_claimed boolean := false;
BEGIN
  IF p_body IS NULL OR jsonb_typeof(p_body) <> 'object' THEN RAISE EXCEPTION 'Invalid Meta CAPI body'; END IF;
  v_event := p_body->'data'->0;
  v_is_purchase := COALESCE(v_event->>'event_name' = 'Purchase', false);
  IF v_is_purchase THEN
    v_event_id := NULLIF(trim(v_event->>'event_id'), '');
    IF v_event_id IS NULL OR v_event_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' THEN RETURN false; END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.orders o
      WHERE o.id=v_event_id::uuid AND o.source::text='web' AND o.marketing_source='facebook_ads'
        AND COALESCE(o.originated_from_import,false) IS FALSE
        AND COALESCE(o.originated_from_incomplete,false) IS FALSE
        AND COALESCE(o.total,0)>0
        AND EXISTS (SELECT 1 FROM public.order_items oi WHERE oi.order_id=o.id)
    ) THEN RETURN false; END IF;
    INSERT INTO public.meta_capi_purchase_dispatches(event_id) VALUES (v_event_id)
    ON CONFLICT (event_id) DO NOTHING;
    v_claimed := FOUND;
    IF NOT v_claimed THEN RETURN true; END IF;
  END IF;
  SELECT NULLIF(trim(config->>'pixel_id'),''),NULLIF(trim(config->>'access_token'),'')
  INTO v_pixel_id,v_access_token FROM public.integrations
  WHERE name='facebook_capi' AND is_active=true LIMIT 1;
  IF v_pixel_id IS NULL OR v_access_token IS NULL THEN
    IF v_claimed THEN DELETE FROM public.meta_capi_purchase_dispatches WHERE event_id=v_event_id; END IF;
    RETURN false;
  END IF;
  v_test_code := COALESCE(
    NULLIF(trim((SELECT config->>'test_event_code' FROM public.integrations WHERE name='facebook_capi' AND is_active=true LIMIT 1)),''),
    NULLIF(trim((SELECT config->>'testEventCode' FROM public.integrations WHERE name='facebook_capi' AND is_active=true LIMIT 1)),'')
  );
  IF v_test_code IS NOT NULL THEN v_body := v_body || jsonb_build_object('test_event_code',v_test_code); END IF;
  SELECT net.http_post(
    url:='https://graph.facebook.com/v23.0/'||v_pixel_id||'/events?access_token='||v_access_token,
    headers:=jsonb_build_object('Content-Type','application/json'),body:=v_body,timeout_milliseconds:=15000
  ) INTO v_request_id;
  IF v_claimed THEN UPDATE public.meta_capi_purchase_dispatches SET request_id=v_request_id WHERE event_id=v_event_id; END IF;
  IF v_request_id IS NULL THEN
    IF v_claimed THEN DELETE FROM public.meta_capi_purchase_dispatches WHERE event_id=v_event_id; END IF;
    RETURN false;
  END IF;
  RETURN true;
EXCEPTION WHEN OTHERS THEN
  IF v_claimed THEN DELETE FROM public.meta_capi_purchase_dispatches WHERE event_id=v_event_id; END IF;
  RAISE WARNING 'Meta CAPI dispatch failed: %',SQLERRM; RETURN false;
END;
$function$;

CREATE OR REPLACE FUNCTION public.queue_meta_capi_purchase(p_event_id text,p_body jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog','public'
AS $function$
BEGIN
  IF NULLIF(trim(p_event_id),'') IS NULL
     OR p_event_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
     OR p_body IS NULL OR jsonb_typeof(p_body)<>'object'
     OR jsonb_typeof(p_body->'data')<>'array' OR jsonb_array_length(p_body->'data')<>1
     OR p_body->'data'->0->>'event_name'<>'Purchase'
     OR p_body->'data'->0->>'event_id' IS DISTINCT FROM p_event_id THEN RETURN false; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.orders o
    WHERE o.id=p_event_id::uuid AND o.source::text='web' AND o.marketing_source='facebook_ads'
      AND COALESCE(o.originated_from_import,false) IS FALSE
      AND COALESCE(o.originated_from_incomplete,false) IS FALSE
      AND COALESCE(o.total,0)>0
      AND EXISTS (SELECT 1 FROM public.order_items oi WHERE oi.order_id=o.id)
  ) THEN RETURN false; END IF;
  INSERT INTO public.meta_capi_purchase_outbox(event_id,payload) VALUES (p_event_id,p_body)
  ON CONFLICT (event_id) DO NOTHING;
  RETURN true;
EXCEPTION WHEN OTHERS THEN RETURN false;
END;
$function$;

CREATE OR REPLACE FUNCTION public.dispatch_landing_purchase(p_intent_id uuid,p_order_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog'
AS $function$
DECLARE v_order_id uuid; v_source text; v_marketing_source text; v_imported boolean; v_incomplete boolean;
BEGIN
  SELECT i.final_order_id,o.source::text,o.marketing_source,
         COALESCE(o.originated_from_import,false),COALESCE(o.originated_from_incomplete,false)
  INTO v_order_id,v_source,v_marketing_source,v_imported,v_incomplete
  FROM public.landing_checkout_intents i LEFT JOIN public.orders o ON o.id=i.final_order_id
  WHERE i.id=p_intent_id AND i.state='finalized';
  IF v_order_id IS NULL OR v_order_id<>p_order_id OR v_source<>'web' OR v_imported OR v_incomplete THEN RETURN false; END IF;
  IF v_marketing_source='facebook_ads' THEN
    PERFORM public.send_timer_landing_purchase(p_intent_id); RETURN true;
  ELSIF v_marketing_source='tiktok_ads' THEN
    PERFORM public.send_timer_tiktok_purchase(p_intent_id); RETURN true;
  END IF;
  RETURN false;
END;
$function$;

CREATE OR REPLACE FUNCTION public.send_timer_landing_purchase(p_intent_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog','extensions'
AS $function$
DECLARE i record; o record; v_ph text; v_items jsonb;
BEGIN
  SELECT * INTO i FROM public.landing_checkout_intents WHERE id=p_intent_id;
  IF i.final_order_id IS NULL THEN RETURN; END IF;
  SELECT id,total,customer_phone,customer_name,district,thana,client_ip,source,marketing_source,
         originated_from_import,originated_from_incomplete INTO o
  FROM public.orders WHERE id=i.final_order_id;
  IF o.id IS NULL OR COALESCE(o.source::text,'')<>'web' OR o.marketing_source<>'facebook_ads'
     OR COALESCE(o.originated_from_import,false) OR COALESCE(o.originated_from_incomplete,false) THEN RETURN; END IF;
  v_ph:=regexp_replace(COALESCE(o.customer_phone,''),'\\D','','g');
  IF v_ph<>'' AND v_ph NOT LIKE '880%' THEN v_ph:=regexp_replace(v_ph,'^0','880'); END IF;
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id',COALESCE(product_id::text,'landing-item'),'quantity',quantity,'item_price',price)),'[]'::jsonb)
  INTO v_items FROM public.order_items WHERE order_id=o.id;
  PERFORM public.dispatch_meta_capi_event(jsonb_build_object('data',jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
    'event_name','Purchase','event_time',extract(epoch from now())::bigint,'event_id',o.id::text,'action_source','website',
    'event_source_url',NULLIF(i.source_url,''),
    'user_data',jsonb_strip_nulls(jsonb_build_object(
      'ph',CASE WHEN v_ph<>'' THEN jsonb_build_array(encode(digest(v_ph,'sha256'),'hex')) END,
      'external_id',jsonb_build_array(encode(digest(COALESCE(NULLIF(v_ph,''),o.id::text),'sha256'),'hex'),encode(digest(o.id::text,'sha256'),'hex')),
      'fn',CASE WHEN NULLIF(trim(o.customer_name),'') IS NOT NULL THEN jsonb_build_array(encode(digest(lower(split_part(trim(o.customer_name),' ',1)),'sha256'),'hex')) END,
      'country',jsonb_build_array(encode(digest('bd','sha256'),'hex')),'fbp',NULLIF(i.fbp,''),'fbc',NULLIF(i.fbc,''),
      'client_user_agent',NULLIF(i.user_agent,''),'client_ip_address',NULLIF(o.client_ip::text,'')
    )),
    'custom_data',jsonb_build_object('currency','BDT','value',COALESCE(o.total,0),'order_id',o.id::text,'contents',v_items,'content_type','product')
  )))));
EXCEPTION WHEN OTHERS THEN RAISE WARNING 'timer Meta Purchase failed: %',SQLERRM;
END;
$function$;

CREATE OR REPLACE FUNCTION public.send_timer_tiktok_purchase(p_intent_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog','extensions'
AS $function$
DECLARE i record; o record; v_items jsonb; v_source_url text;
BEGIN
  SELECT * INTO i FROM public.landing_checkout_intents WHERE id=p_intent_id;
  IF i.final_order_id IS NULL THEN RETURN; END IF;
  SELECT id,total,customer_phone,client_ip,source,marketing_source,originated_from_import,originated_from_incomplete
  INTO o FROM public.orders WHERE id=i.final_order_id;
  IF o.id IS NULL OR COALESCE(o.source::text,'')<>'web' OR o.marketing_source<>'tiktok_ads'
     OR COALESCE(o.originated_from_import,false) OR COALESCE(o.originated_from_incomplete,false) THEN RETURN; END IF;
  SELECT COALESCE(jsonb_agg(jsonb_build_object('content_id',COALESCE(product_id::text,'landing-item'),'quantity',quantity,'price',price)),'[]'::jsonb)
  INTO v_items FROM public.order_items WHERE order_id=o.id;
  v_source_url:=CASE
    WHEN lower(substring(COALESCE(i.source_url,'') from '^https?://([^/:?#]+)')) IN ('oronnonogor.com','www.oronnonogor.com','sheikhseeds.com','www.sheikhseeds.com')
    THEN i.source_url ELSE NULL END;
  PERFORM net.http_post(
    url:='https://oronnonogor.com/api/public/tiktok-events',
    headers:=jsonb_build_object('Content-Type','application/json'),
    body:=jsonb_strip_nulls(jsonb_build_object(
      'event','Purchase','event_id',o.id::text,'event_time',extract(epoch from now())::bigint,'event_source_url',v_source_url,
      'properties',jsonb_build_object('currency','BDT','value',COALESCE(o.total,0),'order_id',o.id::text,'contents',v_items,'content_type','product'),
      'ttclid',NULLIF((regexp_match(COALESCE(i.source_url,''),'[?&]ttclid=([^&#]+)'))[1],''),
      'externalId',COALESCE(NULLIF(i.device_id,''),o.id::text),'phone',NULLIF(o.customer_phone,''),
      'clientIp',NULLIF(o.client_ip::text,''),'userAgent',NULLIF(i.user_agent,'')
    ))
  );
EXCEPTION WHEN OTHERS THEN RAISE WARNING 'TikTok timer Purchase dispatch failed: %',SQLERRM;
END;
$function$;
