CREATE OR REPLACE FUNCTION public.create_landing_checkout_intent(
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
  p_alternative_phone text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_id uuid;
  v_device_id text := nullif(trim(coalesce(p_device_id,'')), '');
  v_alternative_phone text := nullif(trim(coalesce(p_alternative_phone,'')), '');
  v_wait_minutes integer;
BEGIN
  IF coalesce(trim(p_customer_name),'')='' THEN RAISE EXCEPTION 'Customer name is required'; END IF;
  IF p_customer_phone !~ '^01[3-9][0-9]{8}$' THEN RAISE EXCEPTION 'Invalid Bangladesh mobile number'; END IF;
  IF v_alternative_phone IS NOT NULL AND v_alternative_phone !~ '^01[3-9][0-9]{8}$' THEN
    RAISE EXCEPTION 'Invalid Bangladesh alternative mobile number';
  END IF;
  IF coalesce(trim(p_customer_address),'')='' THEN RAISE EXCEPTION 'Customer address is required'; END IF;
  IF jsonb_typeof(p_seed_items)<>'array' OR jsonb_array_length(p_seed_items)<1 THEN RAISE EXCEPTION 'At least one seed item is required'; END IF;
  IF coalesce(p_delivery_fee,0)<0 OR p_delivery_fee>10000 THEN RAISE EXCEPTION 'Invalid delivery fee'; END IF;
  IF public.is_blocked_visitor(p_client_ip,p_customer_phone) THEN RAISE EXCEPTION 'আপনাকে block করা হয়েছে'; END IF;

  -- Keep the phone-window check inside this SECURITY DEFINER transaction.
  -- The public API key must not receive EXECUTE on the private lookup function.
  v_wait_minutes := public.phone_repeat_wait_minutes(p_customer_phone);
  IF COALESCE(v_wait_minutes, 0) > 0 THEN
    RAISE EXCEPTION 'আপনি ইতিমধ্যে একটি অর্ডার করেছেন। দয়া করে অপেক্ষা করুন, আপনাকে কল করা হবে। পরবর্তী অর্ডার করতে আরও % মিনিট অপেক্ষা করুন।', v_wait_minutes;
  END IF;

  INSERT INTO public.landing_checkout_intents(
    checkout_session_id,customer_name,customer_phone,customer_address,notes,
    delivery_fee,seed_items,nutrimix_item,client_ip,device_id,alternative_phone
  )
  VALUES(
    p_checkout_session_id,trim(p_customer_name),p_customer_phone,trim(p_customer_address),
    p_notes,p_delivery_fee,p_seed_items,p_nutrimix_item,p_client_ip,v_device_id,v_alternative_phone
  )
  ON CONFLICT (checkout_session_id) DO UPDATE
    SET customer_name=excluded.customer_name,
        customer_phone=excluded.customer_phone,
        customer_address=excluded.customer_address,
        notes=excluded.notes,
        delivery_fee=excluded.delivery_fee,
        seed_items=excluded.seed_items,
        nutrimix_item=excluded.nutrimix_item,
        client_ip=excluded.client_ip,
        device_id=excluded.device_id,
        alternative_phone=excluded.alternative_phone
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$function$;
