-- Enforce the 24-hour phone repeat-order guard at the database finalization boundary.
-- This protects direct finalization, home checkout, Nutrimix decisions and expiry fallback.
CREATE OR REPLACE FUNCTION public.finalize_landing_checkout_intent(p_intent_id uuid, p_include_nutrimix boolean DEFAULT false)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_intent public.landing_checkout_intents%ROWTYPE;
  v_order_id uuid;
  v_item jsonb;
  v_items jsonb := '[]'::jsonb;
  v_subtotal numeric := 0;
  v_marketing_source text;
  v_wait_minutes integer;
BEGIN
  SELECT * INTO v_intent
  FROM public.landing_checkout_intents
  WHERE id = p_intent_id
  FOR UPDATE;

  IF NOT FOUND THEN RAISE EXCEPTION 'Checkout intent not found'; END IF;
  IF v_intent.final_order_id IS NOT NULL THEN RETURN v_intent.final_order_id; END IF;

  IF public.is_blocked_visitor(v_intent.client_ip, v_intent.customer_phone) THEN
    RAISE EXCEPTION 'আপনাকে block করা হয়েছে';
  END IF;

  v_wait_minutes := public.phone_repeat_wait_minutes(v_intent.customer_phone);
  IF COALESCE(v_wait_minutes, 0) > 0 THEN
    RAISE EXCEPTION 'আপনি ইতিমধ্যে একটি অর্ডার করেছেন। দয়া করে অপেক্ষা করুন, আপনাকে কল করা হবে। পরবর্তী অর্ডার করতে আরও % মিনিট অপেক্ষা করুন।', v_wait_minutes;
  END IF;

  v_marketing_source := CASE
    WHEN v_intent.marketing_source IN ('facebook_ads','tiktok_ads','organic','direct','manual_order')
      THEN v_intent.marketing_source
    ELSE public.classify_marketing_source(v_intent.source_url)
  END;

  FOR v_item IN SELECT value FROM jsonb_array_elements(v_intent.seed_items) LOOP
    v_items := v_items || jsonb_build_array(jsonb_build_object(
      'id', COALESCE(v_item->>'id',''),
      'name', COALESCE(v_item->>'name',''),
      'price', GREATEST(0, COALESCE((v_item->>'price')::numeric,0)),
      'quantity', GREATEST(1, LEAST(1000, COALESCE((v_item->>'quantity')::integer,1))),
      'is_freebie', COALESCE((v_item->>'is_freebie')::boolean,false)
    ));
  END LOOP;

  IF p_include_nutrimix AND v_intent.nutrimix_item IS NOT NULL THEN
    v_items := v_items || jsonb_build_array(jsonb_build_object(
      'id', COALESCE(v_intent.nutrimix_item->>'id','landing-popup-nutrimix'),
      'name', COALESCE(v_intent.nutrimix_item->>'name','NUTRIMIX'),
      'price', GREATEST(0, COALESCE((v_intent.nutrimix_item->>'price')::numeric,0)),
      'quantity', 1
    ));
  END IF;

  v_order_id := public.place_public_order(
    v_intent.customer_name, v_intent.customer_phone, v_intent.customer_address,
    v_intent.delivery_fee, v_items, v_intent.notes, v_intent.client_ip,
    v_intent.device_id, v_intent.alternative_phone
  );

  SELECT COALESCE(SUM((x->>'price')::numeric * GREATEST(1,LEAST(1000,COALESCE((x->>'quantity')::integer,1)))),0)
    INTO v_subtotal
  FROM jsonb_array_elements(v_items) x;

  UPDATE public.orders
  SET delivery_fee = GREATEST(0, FLOOR(COALESCE(v_intent.delivery_fee,0))),
      subtotal = v_subtotal,
      total = v_subtotal + GREATEST(0, FLOOR(COALESCE(v_intent.delivery_fee,0))),
      marketing_source = v_marketing_source
  WHERE id = v_order_id;

  UPDATE public.landing_checkout_intents
    SET state='finalized', final_order_id=v_order_id, finalized_at=now(),
        marketing_source = v_marketing_source
  WHERE id=v_intent.id;

  RETURN v_order_id;
END;
$function$;
