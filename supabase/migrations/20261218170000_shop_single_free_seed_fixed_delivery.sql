-- Shop checkout: one free seed packet, no minimum-spend gate for that packet,
-- and a fixed editable shop delivery fee. Landing-page delivery fallbacks stay
-- on the existing tier rules.

DO $migration$
DECLARE
  v_definition text;
BEGIN
  SELECT pg_get_functiondef(
    'public.place_public_order(text,text,text,numeric,jsonb,text,text,text,text)'::regprocedure
  ) INTO v_definition;

  IF position($old$
  IF v_freebie_count > 2 OR (v_freebie_count >= 1 AND v_subtotal < 500) OR (v_freebie_count > 1 AND v_subtotal < 1000) THEN RAISE EXCEPTION 'ফ্রি বীজের অফার পেতে ন্যূনতম ৫০০/১০০০ টাকার পণ্য যোগ করুন'; END IF;
$old$ in v_definition) = 0 THEN
    RAISE EXCEPTION 'Expected legacy freebie rule was not found; aborting migration';
  END IF;

  v_definition := replace(
    v_definition,
    $old$
  IF v_freebie_count > 2 OR (v_freebie_count >= 1 AND v_subtotal < 500) OR (v_freebie_count > 1 AND v_subtotal < 1000) THEN RAISE EXCEPTION 'ফ্রি বীজের অফার পেতে ন্যূনতম ৫০০/১০০০ টাকার পণ্য যোগ করুন'; END IF;
$old$,
    $new$
  IF v_freebie_count > 1 THEN RAISE EXCEPTION 'এক অর্ডারে শুধু একটি ফ্রি বীজের প্যাকেট নেওয়া যাবে'; END IF;
$new$
  );

  IF position('v_landing_fallback_fee' in v_definition) = 0 THEN
    v_definition := replace(
      v_definition,
      '  v_server_delivery_fee numeric := 0;',
      '  v_server_delivery_fee numeric := 0;' || E'\n' || '  v_landing_fallback_fee numeric := 120;'
    );
  END IF;

  IF position('v_landing_fallback_fee := 120;' in v_definition) = 0 THEN
    v_definition := replace(
      v_definition,
      $old$  v_server_delivery_fee := 120;
  FOR v_rule IN SELECT value FROM jsonb_array_elements(v_rules) ORDER BY coalesce((value->>'min_order')::numeric, 0) ASC LOOP v_min_order := greatest(0, floor(coalesce((v_rule->>'min_order')::numeric, 0))); v_fee := greatest(0, floor(coalesce((v_rule->>'fee')::numeric, 0))); IF v_min_order <= v_subtotal THEN v_server_delivery_fee := v_fee; END IF; END LOOP;$old$,
      $new$  v_landing_fallback_fee := 120;
  FOR v_rule IN SELECT value FROM jsonb_array_elements(v_rules) ORDER BY coalesce((value->>'min_order')::numeric, 0) ASC LOOP v_min_order := greatest(0, floor(coalesce((v_rule->>'min_order')::numeric, 0))); v_fee := greatest(0, floor(coalesce((v_rule->>'fee')::numeric, 0))); IF v_min_order <= v_subtotal THEN v_landing_fallback_fee := v_fee; END IF; END LOOP;
  v_server_delivery_fee := greatest(0, floor(coalesce(nullif(v_settings->>'shop_fixed_delivery_fee','')::numeric, 150)));$new$
    );
  END IF;

  v_definition := replace(
    v_definition,
    'lp.main_delivery_fee, lp.delivery_inside, v_server_delivery_fee',
    'lp.main_delivery_fee, lp.delivery_inside, v_landing_fallback_fee'
  );
  v_definition := replace(
    v_definition,
    'lp.delivery_inside, v_server_delivery_fee',
    'lp.delivery_inside, v_landing_fallback_fee'
  );

  IF position('v_landing_fallback_fee' in v_definition) = 0
     OR position('shop_fixed_delivery_fee' in v_definition) = 0
     OR position('v_freebie_count > 1' in v_definition) = 0 THEN
    RAISE EXCEPTION 'Shop checkout migration did not apply all expected function changes';
  END IF;

  EXECUTE v_definition;
END;
$migration$;
