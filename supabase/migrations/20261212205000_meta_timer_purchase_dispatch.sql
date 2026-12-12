-- Dispatch Meta Purchase only after the server has actually created a timer-finalized web order.
-- The order UUID is the shared Browser Pixel eventID and CAPI event_id, so Meta deduplicates the pair.
CREATE OR REPLACE FUNCTION public.send_timer_meta_purchase(p_intent_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'extensions'
AS $function$
DECLARE
  i public.landing_checkout_intents%ROWTYPE;
  o record;
  v_phone text;
  v_items jsonb;
  v_payload jsonb;
  v_dispatched boolean;
  v_queued boolean;
BEGIN
  SELECT * INTO i
  FROM public.landing_checkout_intents
  WHERE id = p_intent_id;

  IF NOT FOUND OR i.final_order_id IS NULL THEN
    RETURN;
  END IF;

  SELECT id, created_at, total, customer_phone, customer_name, client_ip, source
    INTO o
  FROM public.orders
  WHERE id = i.final_order_id;

  IF o.id IS NULL
     OR COALESCE(o.source::text, '') <> 'web'
     OR COALESCE(o.total, 0) <= 0 THEN
    RETURN;
  END IF;

  SELECT COALESCE(
    jsonb_agg(jsonb_build_object(
      'id', COALESCE(product_id::text, 'landing-item'),
      'quantity', quantity,
      'item_price', price
    )),
    '[]'::jsonb
  )
  INTO v_items
  FROM public.order_items
  WHERE order_id = o.id;

  IF jsonb_array_length(v_items) = 0 THEN
    RETURN;
  END IF;

  v_phone := regexp_replace(COALESCE(o.customer_phone, ''), '[^0-9]', '', 'g');
  IF v_phone <> '' AND v_phone NOT LIKE '880%' THEN
    v_phone := regexp_replace(v_phone, '^0', '880');
  END IF;

  v_payload := jsonb_build_object(
    'data',
    jsonb_build_array(
      jsonb_strip_nulls(
        jsonb_build_object(
          'event_name', 'Purchase',
          'event_time', extract(epoch FROM o.created_at)::bigint,
          'event_id', o.id::text,
          'action_source', 'website',
          'event_source_url', NULLIF(i.source_url, ''),
          'user_data', jsonb_strip_nulls(
            jsonb_build_object(
              'ph', CASE WHEN v_phone <> '' THEN jsonb_build_array(encode(digest(v_phone, 'sha256'), 'hex')) END,
              'external_id', jsonb_build_array(
                encode(digest(COALESCE(NULLIF(v_phone, ''), o.id::text), 'sha256'), 'hex'),
                encode(digest(o.id::text, 'sha256'), 'hex')
              ),
              'fn', CASE
                WHEN NULLIF(trim(o.customer_name), '') IS NOT NULL
                THEN jsonb_build_array(encode(digest(lower(split_part(trim(o.customer_name), ' ', 1)), 'sha256'), 'hex'))
              END,
              'country', jsonb_build_array(encode(digest('bd', 'sha256'), 'hex')),
              'fbp', NULLIF(i.fbp, ''),
              'fbc', NULLIF(i.fbc, ''),
              'client_user_agent', NULLIF(i.user_agent, ''),
              'client_ip_address', NULLIF(o.client_ip::text, '')
            )
          ),
          'custom_data', jsonb_build_object(
            'currency', 'BDT',
            'value', COALESCE(o.total, 0),
            'order_id', o.id::text,
            'contents', v_items,
            'content_type', 'product',
            'num_items', (
              SELECT COALESCE(SUM(GREATEST(1, COALESCE((item->>'quantity')::integer, 1))), 0)
              FROM jsonb_array_elements(v_items) AS items(item)
            )
          )
        )
      )
    )
  );

  v_dispatched := public.dispatch_meta_capi_event(v_payload);
  IF NOT COALESCE(v_dispatched, false) THEN
    v_queued := public.queue_meta_capi_purchase(o.id::text, v_payload);
    IF NOT COALESCE(v_queued, false) THEN
      RAISE WARNING 'Meta Purchase could not be dispatched or queued for order %', o.id;
    END IF;
  END IF;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'Timer Meta Purchase dispatch failed: %', SQLERRM;
END;
$function$;

REVOKE ALL ON FUNCTION public.send_timer_meta_purchase(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.send_timer_meta_purchase(uuid) TO postgres, service_role;

-- The browser-facing server function uses the service-role client. Do not expose
-- this SECURITY DEFINER dispatch helper as a public RPC.
REVOKE ALL ON FUNCTION public.dispatch_landing_purchase(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.dispatch_landing_purchase(uuid, uuid) TO service_role;

-- send_timer_landing_purchase already dispatches TikTok as its final step.
-- Remove the second identical TikTok call so one finalization makes one TikTok request.
CREATE OR REPLACE FUNCTION public.dispatch_landing_purchase(p_intent_id uuid, p_order_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_order_id uuid;
  v_source text;
BEGIN
  SELECT i.final_order_id, o.source::text
    INTO v_order_id, v_source
  FROM public.landing_checkout_intents i
  LEFT JOIN public.orders o ON o.id = i.final_order_id
  WHERE i.id = p_intent_id
    AND i.state = 'finalized';

  IF v_order_id IS NULL OR v_order_id <> p_order_id OR v_source <> 'web' THEN
    RETURN false;
  END IF;

  PERFORM public.send_timer_landing_purchase(p_intent_id);
  RETURN true;
END;
$function$;

-- The scheduled fallback creates a real web order after the popup timeout.
-- Send its server Purchase only after that order exists; event_id remains the order UUID.
CREATE OR REPLACE FUNCTION public.finalize_expired_landing_checkout_intents()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  r record;
  v_count integer := 0;
  v_msg text;
BEGIN
  FOR r IN
    SELECT id, retry_count
    FROM public.landing_checkout_intents
    WHERE state = 'pending'
      AND expires_at <= now()
      AND (next_retry_at IS NULL OR next_retry_at <= now())
    ORDER BY expires_at
    FOR UPDATE SKIP LOCKED
    LIMIT 100
  LOOP
    BEGIN
      PERFORM public.finalize_landing_checkout_intent(r.id, false);
      -- No Purchase is sent before finalization. This function validates the
      -- completed web order and uses the same order UUID for server deduplication.
      PERFORM public.send_timer_meta_purchase(r.id);

      UPDATE public.landing_checkout_intents
        SET retry_count = 0, next_retry_at = NULL
        WHERE id = r.id;

      v_count := v_count + 1;
    EXCEPTION WHEN OTHERS THEN
      v_msg := SQLERRM;
      IF v_msg LIKE '%ইতিমধ্যে একটি অর্ডার%' OR v_msg LIKE '%block%' OR v_msg LIKE '%সঠিক%' OR r.retry_count >= 5 THEN
        UPDATE public.landing_checkout_intents
          SET state = 'cancelled', next_retry_at = NULL, retry_count = retry_count + 1
          WHERE id = r.id;
      ELSE
        UPDATE public.landing_checkout_intents
          SET retry_count = retry_count + 1,
              next_retry_at = now() + CASE
                WHEN retry_count < 1 THEN interval '5 minutes'
                WHEN retry_count < 2 THEN interval '15 minutes'
                WHEN retry_count < 3 THEN interval '30 minutes'
                WHEN retry_count < 4 THEN interval '1 hour'
                ELSE interval '3 hours'
              END
          WHERE id = r.id;
      END IF;
    END;
  END LOOP;
  RETURN v_count;
END;
$function$;
