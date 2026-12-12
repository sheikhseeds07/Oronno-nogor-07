-- Only confirmed paid Meta-attributed web orders may emit Meta Purchase.
-- Incomplete/timer-finalized intents and Direct/Organic/Google/TikTok traffic are excluded.
-- A fresh fbc (within 7 days of order creation) is accepted as proof of a Meta click
-- only when no explicit non-Meta source has been classified.

CREATE OR REPLACE FUNCTION public.is_recent_meta_fbc(
  p_fbc text,
  p_reference_time timestamptz DEFAULT now()
)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path TO ''
AS $function$
  SELECT CASE
    WHEN COALESCE(p_fbc, '') ~ '^fb\.1\.[0-9]{13}\..+' THEN
      split_part(p_fbc, '.', 3)::numeric
        BETWEEN extract(epoch FROM p_reference_time) * 1000 - 604800000
            AND extract(epoch FROM p_reference_time) * 1000 + 300000
    ELSE false
  END;
$function$;

REVOKE ALL ON FUNCTION public.is_recent_meta_fbc(text, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.is_recent_meta_fbc(text, timestamptz) TO postgres, service_role;

-- One authoritative Meta-only dispatcher for confirmed intent-backed web orders.
-- Returns true when the order qualifies for a Browser Pixel Purchase, even if CAPI
-- must fall back to the durable outbox. The order UUID is the shared event_id.
CREATE OR REPLACE FUNCTION public.dispatch_confirmed_meta_purchase(p_order_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'extensions'
AS $function$
DECLARE
  v_order record;
  v_url_source text;
  v_phone text;
  v_items jsonb;
  v_payload jsonb;
  v_dispatched boolean;
  v_queued boolean;
  v_eligible boolean := false;
BEGIN
  SELECT
    o.id,
    o.created_at,
    o.total,
    o.customer_phone,
    o.customer_name,
    o.client_ip::text AS client_ip,
    o.source::text AS order_source,
    o.marketing_source AS order_marketing_source,
    i.id AS intent_id,
    i.state AS intent_state,
    i.finalized_at,
    i.expires_at,
    i.source_url,
    i.fbp,
    i.fbc,
    i.user_agent,
    i.marketing_source AS intent_marketing_source
  INTO v_order
  FROM public.orders o
  JOIN public.landing_checkout_intents i ON i.final_order_id = o.id
  WHERE o.id = p_order_id
  ORDER BY i.created_at DESC
  LIMIT 1;

  IF NOT FOUND
     OR COALESCE(v_order.order_source, '') <> 'web'
     OR COALESCE(v_order.total, 0) <= 0
     OR v_order.intent_state <> 'finalized'
     OR v_order.finalized_at IS NULL
     OR v_order.expires_at IS NULL
     OR v_order.finalized_at >= v_order.expires_at
     OR NOT EXISTS (SELECT 1 FROM public.order_items oi WHERE oi.order_id = v_order.id) THEN
    RETURN false;
  END IF;

  -- An explicit Direct/Organic/Google/TikTok classification always wins.
  IF COALESCE(v_order.order_marketing_source, 'unknown') IN ('direct', 'organic', 'tiktok_ads', 'manual_order')
     OR COALESCE(v_order.intent_marketing_source, 'unknown') IN ('direct', 'organic', 'tiktok_ads', 'manual_order') THEN
    RETURN false;
  END IF;

  IF COALESCE(v_order.order_marketing_source, 'unknown') <> 'facebook_ads'
     AND COALESCE(v_order.intent_marketing_source, 'unknown') <> 'facebook_ads' THEN
    v_url_source := public.classify_marketing_source(v_order.source_url);

    IF v_url_source = 'facebook_ads' THEN
      NULL;
    ELSIF v_url_source IN ('organic', 'tiktok_ads') THEN
      RETURN false;
    ELSIF public.is_recent_meta_fbc(v_order.fbc, v_order.created_at) THEN
      NULL;
    ELSE
      RETURN false;
    END IF;

    UPDATE public.orders
      SET marketing_source = 'facebook_ads'
      WHERE id = v_order.id
        AND COALESCE(marketing_source, 'unknown') = 'unknown';

    UPDATE public.landing_checkout_intents
      SET marketing_source = 'facebook_ads'
      WHERE id = v_order.intent_id
        AND COALESCE(marketing_source, 'unknown') = 'unknown';
  END IF;

  SELECT COALESCE(
    jsonb_agg(jsonb_build_object(
      'id', COALESCE(oi.product_id::text, 'landing-item'),
      'quantity', oi.quantity,
      'item_price', oi.price
    )),
    '[]'::jsonb
  )
  INTO v_items
  FROM public.order_items oi
  WHERE oi.order_id = v_order.id;

  IF jsonb_array_length(v_items) = 0 THEN
    RETURN false;
  END IF;

  v_eligible := true;
  v_phone := regexp_replace(COALESCE(v_order.customer_phone, ''), '[^0-9]', '', 'g');
  IF v_phone <> '' AND v_phone NOT LIKE '880%' THEN
    v_phone := regexp_replace(v_phone, '^0', '880');
  END IF;

  v_payload := jsonb_build_object(
    'data',
    jsonb_build_array(
      jsonb_strip_nulls(
        jsonb_build_object(
          'event_name', 'Purchase',
          'event_time', extract(epoch FROM v_order.created_at)::bigint,
          'event_id', v_order.id::text,
          'action_source', 'website',
          'event_source_url', NULLIF(v_order.source_url, ''),
          'user_data', jsonb_strip_nulls(
            jsonb_build_object(
              'ph', CASE WHEN v_phone <> '' THEN jsonb_build_array(encode(digest(v_phone, 'sha256'), 'hex')) END,
              'external_id', jsonb_build_array(
                encode(digest(COALESCE(NULLIF(v_phone, ''), v_order.id::text), 'sha256'), 'hex'),
                encode(digest(v_order.id::text, 'sha256'), 'hex')
              ),
              'fn', CASE
                WHEN NULLIF(trim(v_order.customer_name), '') IS NOT NULL
                THEN jsonb_build_array(encode(digest(lower(split_part(trim(v_order.customer_name), ' ', 1)), 'sha256'), 'hex'))
              END,
              'country', jsonb_build_array(encode(digest('bd', 'sha256'), 'hex')),
              'fbp', NULLIF(v_order.fbp, ''),
              'fbc', NULLIF(v_order.fbc, ''),
              'client_user_agent', NULLIF(v_order.user_agent, ''),
              'client_ip_address', NULLIF(v_order.client_ip, '')
            )
          ),
          'custom_data', jsonb_build_object(
            'currency', 'BDT',
            'value', COALESCE(v_order.total, 0),
            'order_id', v_order.id::text,
            'contents', v_items,
            'content_type', 'product',
            'num_items', (
              SELECT COALESCE(SUM(GREATEST(1, COALESCE((items.item->>'quantity')::integer, 1))), 0)
              FROM jsonb_array_elements(v_items) AS items(item)
            )
          )
        )
      )
    )
  );

  v_dispatched := public.dispatch_meta_capi_event(v_payload);
  IF NOT COALESCE(v_dispatched, false) THEN
    v_queued := public.queue_meta_capi_purchase(v_order.id::text, v_payload);
    IF NOT COALESCE(v_queued, false) THEN
      RAISE WARNING 'Meta Purchase could not be dispatched or queued for order %', v_order.id;
    END IF;
  END IF;

  RETURN true;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'Confirmed Meta Purchase dispatch failed: %', SQLERRM;
  RETURN v_eligible;
END;
$function$;

REVOKE ALL ON FUNCTION public.dispatch_confirmed_meta_purchase(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.dispatch_confirmed_meta_purchase(uuid) TO postgres, service_role;

-- Central defense-in-depth: Purchase is valid only for a Meta-attributed web order,
-- with real order items, and never for an intent finalized by the expiry fallback.
CREATE OR REPLACE FUNCTION public.dispatch_meta_capi_event(p_body jsonb)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'extensions'
AS $function$
DECLARE
  v_pixel_id text;
  v_access_token text;
  v_request_id bigint;
  v_body jsonb := p_body;
  v_test_code text;
  v_event jsonb;
  v_event_id text;
  v_is_purchase boolean := false;
  v_claimed boolean := false;
BEGIN
  IF p_body IS NULL OR jsonb_typeof(p_body) <> 'object' THEN
    RAISE EXCEPTION 'Invalid Meta CAPI body';
  END IF;

  v_event := p_body->'data'->0;
  v_is_purchase := COALESCE(v_event->>'event_name' = 'Purchase', false);

  IF v_is_purchase THEN
    v_event_id := NULLIF(trim(v_event->>'event_id'), '');
    IF v_event_id IS NULL OR v_event_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' THEN
      RETURN false;
    END IF;

    IF NOT EXISTS (
      SELECT 1
      FROM public.orders o
      WHERE o.id = v_event_id::uuid
        AND o.source::text = 'web'
        AND COALESCE(o.total, 0) > 0
        AND o.marketing_source = 'facebook_ads'
        AND EXISTS (SELECT 1 FROM public.order_items oi WHERE oi.order_id = o.id)
        AND NOT EXISTS (
          SELECT 1
          FROM public.landing_checkout_intents i
          WHERE i.final_order_id = o.id
            AND (
              i.finalized_at IS NULL
              OR i.expires_at IS NULL
              OR i.finalized_at >= i.expires_at
            )
        )
    ) THEN
      RETURN false;
    END IF;

    INSERT INTO public.meta_capi_purchase_dispatches(event_id)
    VALUES (v_event_id)
    ON CONFLICT (event_id) DO NOTHING;

    v_claimed := FOUND;
    IF NOT v_claimed THEN
      RETURN true;
    END IF;
  END IF;

  SELECT NULLIF(trim(config->>'pixel_id'), ''), NULLIF(trim(config->>'access_token'), '')
    INTO v_pixel_id, v_access_token
  FROM public.integrations
  WHERE name = 'facebook_capi' AND is_active = true
  LIMIT 1;

  IF v_pixel_id IS NULL OR v_access_token IS NULL THEN
    IF v_claimed THEN
      DELETE FROM public.meta_capi_purchase_dispatches WHERE event_id = v_event_id;
    END IF;
    RETURN false;
  END IF;

  v_test_code := COALESCE(
    NULLIF(trim((SELECT config->>'test_event_code' FROM public.integrations WHERE name = 'facebook_capi' AND is_active = true LIMIT 1)), ''),
    NULLIF(trim((SELECT config->>'testEventCode' FROM public.integrations WHERE name = 'facebook_capi' AND is_active = true LIMIT 1)), '')
  );

  IF v_test_code IS NOT NULL THEN
    v_body := v_body || jsonb_build_object('test_event_code', v_test_code);
  END IF;

  SELECT net.http_post(
    url := 'https://graph.facebook.com/v23.0/' || v_pixel_id || '/events?access_token=' || v_access_token,
    headers := jsonb_build_object('Content-Type', 'application/json'),
    body := v_body,
    timeout_milliseconds := 15000
  )
  INTO v_request_id;

  IF v_claimed THEN
    UPDATE public.meta_capi_purchase_dispatches
      SET request_id = v_request_id
      WHERE event_id = v_event_id;
  END IF;

  IF v_request_id IS NULL THEN
    IF v_claimed THEN
      DELETE FROM public.meta_capi_purchase_dispatches WHERE event_id = v_event_id;
    END IF;
    RETURN false;
  END IF;

  RETURN true;
EXCEPTION WHEN OTHERS THEN
  IF v_claimed THEN
    DELETE FROM public.meta_capi_purchase_dispatches WHERE event_id = v_event_id;
  END IF;
  RAISE WARNING 'Meta CAPI dispatch failed: %', SQLERRM;
  RETURN false;
END;
$function$;

-- A landing/home intent can emit Meta Purchase only after an actual customer
-- confirmation before expiry. Timer-finalized incomplete orders never qualify.
-- TikTok Purchase remains isolated to TikTok-attributed confirmed orders.
CREATE OR REPLACE FUNCTION public.dispatch_landing_purchase(p_intent_id uuid, p_order_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_order_id uuid;
  v_source text;
  v_order_marketing_source text;
  v_intent_marketing_source text;
  v_state text;
  v_finalized_at timestamptz;
  v_expires_at timestamptz;
BEGIN
  SELECT
    i.final_order_id,
    o.source::text,
    o.marketing_source,
    i.marketing_source,
    i.state,
    i.finalized_at,
    i.expires_at
  INTO
    v_order_id,
    v_source,
    v_order_marketing_source,
    v_intent_marketing_source,
    v_state,
    v_finalized_at,
    v_expires_at
  FROM public.landing_checkout_intents i
  LEFT JOIN public.orders o ON o.id = i.final_order_id
  WHERE i.id = p_intent_id;

  IF v_order_id IS NULL
     OR v_order_id <> p_order_id
     OR v_source <> 'web'
     OR v_state <> 'finalized'
     OR v_finalized_at IS NULL
     OR v_expires_at IS NULL
     OR v_finalized_at >= v_expires_at THEN
    RETURN false;
  END IF;

  IF v_order_marketing_source = 'tiktok_ads' OR v_intent_marketing_source = 'tiktok_ads' THEN
    PERFORM public.send_timer_tiktok_purchase(p_intent_id);
    RETURN false;
  END IF;

  RETURN public.dispatch_confirmed_meta_purchase(p_order_id);
END;
$function$;
