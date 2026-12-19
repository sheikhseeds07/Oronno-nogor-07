-- Reduce checkout latency without dropping fraud checks or purchase tracking.
-- Intent creation + attribution persistence now share one database transaction.
CREATE OR REPLACE FUNCTION public.create_landing_checkout_intent_with_tracking(
  p_checkout_session_id uuid,
  p_customer_name text,
  p_customer_phone text,
  p_customer_address text,
  p_delivery_fee numeric,
  p_seed_items jsonb,
  p_nutrimix_item jsonb,
  p_notes text,
  p_client_ip text,
  p_device_id text,
  p_alternative_phone text,
  p_fbp text,
  p_fbc text,
  p_user_agent text,
  p_source_url text,
  p_marketing_source text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_intent_id uuid;
BEGIN
  v_intent_id := public.create_landing_checkout_intent(
    p_checkout_session_id, p_customer_name, p_customer_phone,
    p_customer_address, p_delivery_fee, p_seed_items, p_nutrimix_item,
    p_notes, p_client_ip, p_device_id, p_alternative_phone
  );
  PERFORM public.set_landing_intent_tracking(
    v_intent_id, p_fbp, p_fbc, p_user_agent, p_source_url, p_marketing_source
  );
  RETURN v_intent_id;
END;
$function$;

-- Finalize the order, enforce device blocks, dispatch the durable pixel
-- queues, and return the order ID + trusted attribution in one RPC.
CREATE OR REPLACE FUNCTION public.finalize_checkout_intent_fast(
  p_intent_id uuid,
  p_include_nutrimix boolean DEFAULT false,
  p_home_checkout boolean DEFAULT false,
  p_emit_purchase boolean DEFAULT true
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_order_id uuid;
  v_marketing_source text;
BEGIN
  IF public.is_landing_checkout_intent_blocked(p_intent_id) THEN
    RAISE EXCEPTION 'আপনাকে block করা হয়েছে';
  END IF;
  IF p_home_checkout THEN
    v_order_id := public.finalize_home_checkout_intent(p_intent_id, p_include_nutrimix);
  ELSE
    v_order_id := public.finalize_landing_checkout_intent(p_intent_id, p_include_nutrimix);
  END IF;
  SELECT COALESCE(marketing_source, 'unknown') INTO v_marketing_source
  FROM public.orders WHERE id = v_order_id;
  IF p_emit_purchase THEN
    BEGIN
      PERFORM public.dispatch_landing_purchase(p_intent_id, v_order_id);
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'Checkout Purchase dispatch failed for order %: %', v_order_id, SQLERRM;
    END;
  END IF;
  RETURN jsonb_build_object('id', v_order_id, 'marketing_source', COALESCE(v_marketing_source, 'unknown'));
END;
$function$;

-- Direct-template/home orders also persist attribution and queue Purchase
-- delivery without waiting for Meta or TikTok network responses.
CREATE OR REPLACE FUNCTION public.finalize_web_order_tracking(
  p_order_id uuid,
  p_marketing_source text,
  p_meta_body jsonb DEFAULT NULL,
  p_tiktok_body jsonb DEFAULT NULL
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_source text := CASE
    WHEN p_marketing_source IN ('facebook_ads','tiktok_ads','organic','direct') THEN p_marketing_source
    ELSE 'unknown'
  END;
  v_order public.orders%ROWTYPE;
  v_request_id bigint;
  v_meta_event jsonb;
  v_meta_body jsonb := p_meta_body;
  v_tiktok_body jsonb := p_tiktok_body;
  v_meta_dispatched boolean := false;
BEGIN
  UPDATE public.orders SET marketing_source = v_source
   WHERE id = p_order_id AND source::text = 'web'
     AND COALESCE(originated_from_import,false) IS FALSE
     AND COALESCE(originated_from_incomplete,false) IS FALSE
  RETURNING * INTO v_order;
  IF NOT FOUND THEN RETURN 'unknown'; END IF;

  BEGIN
    IF v_source = 'facebook_ads' AND v_meta_body IS NOT NULL THEN
      v_meta_event := v_meta_body->'data'->0;
      v_meta_body := jsonb_set(v_meta_body, '{data,0,custom_data,value}', to_jsonb(COALESCE(v_order.total,0)), true);
      IF jsonb_typeof(v_meta_body) = 'object'
         AND jsonb_typeof(v_meta_body->'data') = 'array'
         AND jsonb_array_length(v_meta_body->'data') = 1
         AND v_meta_event->>'event_name' = 'Purchase'
         AND v_meta_event->>'event_id' = p_order_id::text
         AND v_meta_event->>'action_source' = 'website' THEN
        v_meta_dispatched := public.dispatch_meta_capi_event(v_meta_body);
        IF NOT COALESCE(v_meta_dispatched,false) THEN
          IF NOT public.queue_meta_capi_purchase(p_order_id::text, v_meta_body) THEN
            RAISE WARNING 'Meta Purchase was not queued for order %', p_order_id;
          END IF;
        END IF;
      ELSE
        RAISE WARNING 'Invalid Meta Purchase payload for order %', p_order_id;
      END IF;
    ELSIF v_source = 'tiktok_ads' AND v_tiktok_body IS NOT NULL THEN
      IF v_tiktok_body->>'event' = 'Purchase' AND v_tiktok_body->>'event_id' = p_order_id::text THEN
        v_tiktok_body := jsonb_set(v_tiktok_body, '{properties,value}', to_jsonb(COALESCE(v_order.total,0)), true);
        SELECT net.http_post(
          url := 'https://oronnonogor.com/api/public/tiktok-events',
          headers := jsonb_build_object('Content-Type', 'application/json'),
          body := v_tiktok_body
        ) INTO v_request_id;
      ELSE
        RAISE WARNING 'Invalid TikTok Purchase payload for order %', p_order_id;
      END IF;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'Purchase dispatch failed for order %: %', p_order_id, SQLERRM;
  END;

  RETURN v_source;
END;
$function$;

REVOKE ALL ON FUNCTION public.create_landing_checkout_intent_with_tracking(uuid,text,text,text,numeric,jsonb,jsonb,text,text,text,text,text,text,text,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_landing_checkout_intent_with_tracking(uuid,text,text,text,numeric,jsonb,jsonb,text,text,text,text,text,text,text,text,text) TO service_role;
REVOKE ALL ON FUNCTION public.finalize_checkout_intent_fast(uuid,boolean,boolean,boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finalize_checkout_intent_fast(uuid,boolean,boolean,boolean) TO service_role;
REVOKE ALL ON FUNCTION public.finalize_web_order_tracking(uuid,text,jsonb,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finalize_web_order_tracking(uuid,text,jsonb,jsonb) TO service_role;
