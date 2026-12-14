-- Never attach a Test Events code to production Purchase/CAPI events.
-- A test_event_code can route production traffic as test traffic and exclude it from Ads reporting.
UPDATE public.integrations
SET config = COALESCE(config, '{}'::jsonb) - 'test_event_code' - 'testEventCode'
WHERE name = 'facebook_capi';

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
        AND o.marketing_source = 'facebook_ads'
        AND COALESCE(o.originated_from_import, false) IS FALSE
        AND COALESCE(o.originated_from_incomplete, false) IS FALSE
        AND COALESCE(o.total, 0) > 0
        AND EXISTS (SELECT 1 FROM public.order_items oi WHERE oi.order_id = o.id)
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

  -- Deliberately do not read or append integrations.config.test_event_code here.
  -- Test codes must be explicit per test request and must never leak into live events.
  SELECT net.http_post(
    url := 'https://graph.facebook.com/v23.0/' || v_pixel_id || '/events?access_token=' || v_access_token,
    headers := jsonb_build_object('Content-Type', 'application/json'),
    body := v_body,
    timeout_milliseconds := 15000
  ) INTO v_request_id;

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
