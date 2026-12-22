-- Pixel Purchase fixes (2026-12-22, user-approved):
-- * No facebook_ads gate on server Purchase: every real web order (not import,
--   not incomplete-origin) dispatches, matching the browser Purchase with
--   event_id = order UUID for Meta deduplication.
-- * customer_email column + RPC plumbing; hashed `em` in CAPI user_data.
-- * admin_preview / non-production event_source_url never dispatches.
-- Codifies live function bodies that previously existed only outside migrations.

alter table public.landing_checkout_intents add column if not exists customer_email text;
alter table public.orders add column if not exists customer_email text;

create or replace function public.is_blocked_meta_source_url(p_url text)
returns boolean language sql immutable set search_path = pg_catalog as $$
  select p_url is not null and trim(p_url) <> '' and (
    p_url ~* '[?&]admin_preview=1(&|$)'
    or coalesce(substring(lower(trim(p_url)) from '^https?://([^/:?#]+)'), '')
       not in ('oronnonogor.com','www.oronnonogor.com','sheikhseeds.com','www.sheikhseeds.com')
  );
$$;

create or replace function public.set_landing_intent_tracking(
  p_intent_id uuid, p_fbp text, p_fbc text, p_user_agent text,
  p_source_url text, p_marketing_source text default null, p_customer_email text default null)
returns void language plpgsql security definer set search_path = pg_catalog as $fn$
begin
  update public.landing_checkout_intents
     set fbp = coalesce(nullif(left(trim(p_fbp),200),''), fbp),
         fbc = coalesce(nullif(left(trim(p_fbc),500),''), fbc),
         user_agent = coalesce(nullif(left(trim(p_user_agent),500),''), user_agent),
         source_url = coalesce(nullif(left(trim(p_source_url),2000),''), source_url),
         customer_email = coalesce(
           case when lower(trim(coalesce(p_customer_email,''))) ~ '^[^@\s]+@[^@\s]+\.[^@\s]{2,}$'
                then left(lower(trim(p_customer_email)),255) end,
           customer_email),
         marketing_source = case
           when p_marketing_source in ('facebook_ads','tiktok_ads','organic','direct')
             then p_marketing_source else marketing_source end
   where id = p_intent_id;
end $fn$;

create or replace function public.create_landing_checkout_intent_with_tracking(
  p_checkout_session_id uuid, p_customer_name text, p_customer_phone text,
  p_customer_address text, p_delivery_fee numeric, p_seed_items jsonb,
  p_nutrimix_item jsonb, p_notes text, p_client_ip text, p_device_id text,
  p_alternative_phone text, p_fbp text, p_fbc text, p_user_agent text,
  p_source_url text, p_marketing_source text, p_customer_email text default null)
returns uuid language plpgsql security definer set search_path = '' as $fn$
declare v_intent_id uuid;
begin
  v_intent_id := public.create_landing_checkout_intent(
    p_checkout_session_id, p_customer_name, p_customer_phone, p_customer_address,
    p_delivery_fee, p_seed_items, p_nutrimix_item, p_notes, p_client_ip,
    p_device_id, p_alternative_phone);
  perform public.set_landing_intent_tracking(
    v_intent_id, p_fbp, p_fbc, p_user_agent, p_source_url, p_marketing_source, p_customer_email);
  return v_intent_id;
end $fn$;

create or replace function public.dispatch_meta_capi_event(p_body jsonb)
returns boolean language plpgsql security definer
set search_path = pg_catalog, public, extensions as $fn$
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
  IF public.is_blocked_meta_source_url(v_event->>'event_source_url') THEN RETURN false; END IF;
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
$fn$;

create or replace function public.queue_meta_capi_purchase(p_event_id text, p_body jsonb)
returns boolean language plpgsql security definer
set search_path = pg_catalog, public as $fn$
BEGIN
  IF NULLIF(trim(p_event_id), '') IS NULL
     OR p_event_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
     OR p_body IS NULL
     OR jsonb_typeof(p_body) <> 'object'
     OR jsonb_typeof(p_body->'data') <> 'array'
     OR jsonb_array_length(p_body->'data') <> 1
     OR p_body->'data'->0->>'event_name' <> 'Purchase'
     OR p_body->'data'->0->>'event_id' IS DISTINCT FROM p_event_id THEN
    RETURN false;
  END IF;
  IF public.is_blocked_meta_source_url(p_body->'data'->0->>'event_source_url') THEN RETURN false; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.orders o
    WHERE o.id = p_event_id::uuid
      AND o.source::text = 'web'
      AND COALESCE(o.originated_from_import,false) IS FALSE
      AND COALESCE(o.originated_from_incomplete,false) IS FALSE
      AND COALESCE(o.total,0) > 0
      AND EXISTS (SELECT 1 FROM public.order_items oi WHERE oi.order_id=o.id)
  ) THEN
    RETURN false;
  END IF;
  INSERT INTO public.meta_capi_purchase_outbox(event_id,payload)
  VALUES (p_event_id,p_body)
  ON CONFLICT (event_id) DO NOTHING;
  RETURN true;
EXCEPTION WHEN OTHERS THEN
  RETURN false;
END;
$fn$;

drop function if exists public.finalize_web_order_tracking(uuid, text, jsonb, jsonb);
create function public.finalize_web_order_tracking(
  p_order_id uuid, p_marketing_source text, p_meta_body jsonb, p_tiktok_body jsonb,
  p_customer_email text default null)
returns text language plpgsql security definer set search_path = '' as $fn$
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
  v_email text := CASE WHEN lower(trim(coalesce(p_customer_email,''))) ~ '^[^@\s]+@[^@\s]+\.[^@\s]{2,}$'
                        THEN left(lower(trim(p_customer_email)),255) END;
  v_blocked boolean := false;
BEGIN
  UPDATE public.orders SET marketing_source = v_source,
         customer_email = COALESCE(v_email, customer_email)
   WHERE id = p_order_id AND source::text = 'web'
     AND COALESCE(originated_from_import,false) IS FALSE
     AND COALESCE(originated_from_incomplete,false) IS FALSE
  RETURNING * INTO v_order;
  IF NOT FOUND THEN RETURN 'unknown'; END IF;

  BEGIN
    v_blocked := public.is_blocked_meta_source_url(v_meta_body->'data'->0->>'event_source_url')
              OR public.is_blocked_meta_source_url(v_tiktok_body->>'event_source_url');
    IF v_meta_body IS NOT NULL AND NOT v_blocked THEN
      v_meta_event := v_meta_body->'data'->0;
      IF v_email IS NOT NULL AND jsonb_typeof(v_meta_body->'data'->0->'user_data') = 'object'
         AND NOT (v_meta_body->'data'->0->'user_data' ? 'em') THEN
        v_meta_body := jsonb_set(v_meta_body, '{data,0,user_data,em}',
          jsonb_build_array(encode(extensions.digest(v_email, 'sha256'), 'hex')), true);
      END IF;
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
    END IF;
    IF NOT v_blocked AND v_source = 'tiktok_ads' AND v_tiktok_body IS NOT NULL THEN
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
    -- The attribution update remains committed even if a pixel endpoint is down.
    RAISE WARNING 'Purchase dispatch failed for order %: %', p_order_id, SQLERRM;
  END;

  RETURN v_source;
END;
$fn$;
revoke all on function public.finalize_web_order_tracking(uuid, text, jsonb, jsonb, text) from public;
grant execute on function public.finalize_web_order_tracking(uuid, text, jsonb, jsonb, text)
  to anon, authenticated, service_role;

create or replace function public.send_timer_meta_purchase(p_intent_id uuid)
returns void language plpgsql security definer
set search_path = pg_catalog, public, extensions as $fn$
DECLARE
  i public.landing_checkout_intents%ROWTYPE;
  o record;
  v_phone text;
  v_items jsonb;
  v_payload jsonb;
  v_dispatched boolean;
  v_queued boolean;
BEGIN
  SELECT * INTO i FROM public.landing_checkout_intents WHERE id = p_intent_id;
  IF NOT FOUND OR i.final_order_id IS NULL THEN RETURN; END IF;

  SELECT id, created_at, total, customer_phone, customer_name, client_ip, source
    INTO o FROM public.orders WHERE id = i.final_order_id;

  IF o.id IS NULL OR COALESCE(o.source::text, '') <> 'web' OR COALESCE(o.total, 0) <= 0
     OR public.is_blocked_meta_source_url(i.source_url) THEN RETURN; END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', COALESCE(product_id::text, 'landing-item'),
    'quantity', quantity,
    'item_price', price
  )), '[]'::jsonb)
  INTO v_items FROM public.order_items WHERE order_id = o.id;

  IF jsonb_array_length(v_items) = 0 THEN RETURN; END IF;

  v_phone := regexp_replace(COALESCE(o.customer_phone, ''), '[^0-9]', '', 'g');
  IF v_phone <> '' AND v_phone NOT LIKE '880%' THEN
    v_phone := regexp_replace(v_phone, '^0', '880');
  END IF;

  v_payload := jsonb_build_object('data', jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
    'event_name', 'Purchase',
    'event_time', extract(epoch FROM o.created_at)::bigint,
    'event_id', o.id::text,
    'action_source', 'website',
    'event_source_url', NULLIF(i.source_url, ''),
    'user_data', jsonb_strip_nulls(jsonb_build_object(
      'ph', CASE WHEN v_phone <> '' THEN jsonb_build_array(encode(digest(v_phone, 'sha256'), 'hex')) END,
      'em', CASE WHEN NULLIF(trim(COALESCE(i.customer_email,'')), '') IS NOT NULL THEN jsonb_build_array(encode(digest(lower(trim(i.customer_email)), 'sha256'), 'hex')) END,
      'external_id', jsonb_build_array(
        encode(digest(COALESCE(NULLIF(v_phone, ''), o.id::text), 'sha256'), 'hex'),
        encode(digest(o.id::text, 'sha256'), 'hex')
      ),
      'fn', CASE WHEN NULLIF(trim(o.customer_name), '') IS NOT NULL
        THEN jsonb_build_array(encode(digest(lower(split_part(trim(o.customer_name), ' ', 1)), 'sha256'), 'hex')) END,
      'country', jsonb_build_array(encode(digest('bd', 'sha256'), 'hex')),
      'fbp', NULLIF(i.fbp, ''),
      'fbc', NULLIF(i.fbc, ''),
      'client_user_agent', NULLIF(i.user_agent, ''),
      'client_ip_address', NULLIF(o.client_ip::text, '')
    )),
    'custom_data', jsonb_build_object(
      'currency', 'BDT', 'value', COALESCE(o.total, 0), 'order_id', o.id::text,
      'contents', v_items, 'content_type', 'product',
      'num_items', (SELECT COALESCE(SUM(GREATEST(1, COALESCE((item->>'quantity')::integer, 1))), 0)
        FROM jsonb_array_elements(v_items) AS items(item))
    )
  ))));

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
$fn$;
