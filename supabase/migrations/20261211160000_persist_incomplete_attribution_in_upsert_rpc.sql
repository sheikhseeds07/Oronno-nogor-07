-- Persist marketing attribution inside the protected SECURITY DEFINER upsert.
-- This avoids a second, unauthorized direct UPDATE against incomplete_orders.
DROP FUNCTION public.upsert_incomplete_checkout(text,text,text,text,text,numeric,numeric,numeric,text,jsonb);

CREATE FUNCTION public.upsert_incomplete_checkout(
  p_phone text,
  p_ip text,
  p_customer_name text,
  p_customer_address text,
  p_delivery_zone text,
  p_delivery_fee numeric,
  p_subtotal numeric,
  p_total numeric,
  p_note text,
  p_items jsonb,
  p_marketing_source text DEFAULT NULL,
  p_source_url text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  row_id uuid;
  v_marketing_source text;
  v_source_url text := nullif(left(coalesce(p_source_url, ''), 2000), '');
BEGIN
  IF p_phone !~ '^01[3-9][0-9]{8}$' THEN
    RAISE EXCEPTION 'Invalid phone';
  END IF;

  v_marketing_source := CASE
    WHEN p_marketing_source IN ('facebook_ads','tiktok_ads','organic','direct') THEN p_marketing_source
    WHEN v_source_url IS NOT NULL THEN nullif(public.classify_marketing_source(v_source_url), 'unknown')
    ELSE NULL
  END;

  SELECT id INTO row_id
  FROM public.incomplete_orders
  WHERE phone = p_phone
     OR (p_ip IS NOT NULL AND p_ip <> '' AND ip = p_ip)
  ORDER BY updated_at DESC
  LIMIT 1;

  IF row_id IS NULL THEN
    INSERT INTO public.incomplete_orders (
      phone,ip,customer_name,customer_address,delivery_zone,delivery_fee,
      subtotal,total,note,items,marketing_source,source_url
    )
    VALUES (
      p_phone,nullif(p_ip,''),nullif(p_customer_name,''),nullif(p_customer_address,''),
      nullif(p_delivery_zone,''),coalesce(p_delivery_fee,0),coalesce(p_subtotal,0),
      coalesce(p_total,0),nullif(p_note,''),coalesce(p_items,'[]'::jsonb),
      coalesce(v_marketing_source,'unknown'),v_source_url
    )
    RETURNING id INTO row_id;
  ELSE
    UPDATE public.incomplete_orders
    SET phone=p_phone,
        ip=nullif(p_ip,''),
        customer_name=nullif(p_customer_name,''),
        customer_address=nullif(p_customer_address,''),
        delivery_zone=nullif(p_delivery_zone,''),
        delivery_fee=coalesce(p_delivery_fee,0),
        subtotal=coalesce(p_subtotal,0),
        total=coalesce(p_total,0),
        note=nullif(p_note,''),
        items=coalesce(p_items,'[]'::jsonb),
        marketing_source=coalesce(v_marketing_source,marketing_source),
        source_url=coalesce(v_source_url,source_url),
        updated_at=now()
    WHERE id=row_id;

    DELETE FROM public.incomplete_orders
    WHERE (phone=p_phone OR (p_ip IS NOT NULL AND p_ip <> '' AND ip=p_ip))
      AND id<>row_id;
  END IF;

  RETURN row_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.upsert_incomplete_checkout(text,text,text,text,text,numeric,numeric,numeric,text,jsonb,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.upsert_incomplete_checkout(text,text,text,text,text,numeric,numeric,numeric,text,jsonb,text,text) TO anon, authenticated, service_role;
