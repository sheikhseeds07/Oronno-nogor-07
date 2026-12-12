-- Incomplete checkout snapshots are not attributed ad conversions and never emit Purchase.
-- Preserve the operational incomplete pipeline, but strip marketing attribution from it.
CREATE OR REPLACE FUNCTION public.upsert_incomplete_checkout(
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
BEGIN
  IF p_phone !~ '^01[3-9][0-9]{8}$' THEN
    RAISE EXCEPTION 'Invalid phone';
  END IF;

  -- Incomplete checkouts are operational recovery records, not attributed orders.
  SELECT id INTO row_id
  FROM public.incomplete_orders
  WHERE phone = p_phone
  ORDER BY updated_at DESC
  LIMIT 1;

  IF row_id IS NULL THEN
    INSERT INTO public.incomplete_orders (
      phone, ip, customer_name, customer_address, delivery_zone, delivery_fee,
      subtotal, total, note, items, marketing_source, source_url
    )
    VALUES (
      p_phone, nullif(p_ip, ''), nullif(p_customer_name, ''),
      nullif(p_customer_address, ''), nullif(p_delivery_zone, ''),
      coalesce(p_delivery_fee, 0), coalesce(p_subtotal, 0),
      coalesce(p_total, 0), nullif(p_note, ''), coalesce(p_items, '[]'::jsonb),
      'unknown', NULL
    )
    RETURNING id INTO row_id;
  ELSE
    UPDATE public.incomplete_orders
    SET ip = nullif(p_ip, ''),
        customer_name = nullif(p_customer_name, ''),
        customer_address = nullif(p_customer_address, ''),
        delivery_zone = nullif(p_delivery_zone, ''),
        delivery_fee = coalesce(p_delivery_fee, 0),
        subtotal = coalesce(p_subtotal, 0),
        total = coalesce(p_total, 0),
        note = nullif(p_note, ''),
        items = coalesce(p_items, '[]'::jsonb),
        marketing_source = 'unknown',
        source_url = NULL,
        updated_at = now()
    WHERE id = row_id;
  END IF;

  RETURN row_id;
END;
$function$;

-- The 20-minute recovery cron may move a stale snapshot into the operational
-- Processing queue, but that does not convert it into a customer-placed order.
CREATE OR REPLACE FUNCTION public.promote_stale_incomplete_orders()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  r record;
  new_id uuid;
  promoted int := 0;
  subtotal_calc numeric;
  fee numeric;
  total_calc numeric;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = 'incomplete_orders' AND c.relkind = 'r'
  ) THEN
    RETURN 0;
  END IF;

  FOR r IN
    SELECT * FROM public.incomplete_orders
    WHERE created_at <= now() - interval '20 minutes'
    ORDER BY created_at ASC
    LIMIT 200
    FOR UPDATE SKIP LOCKED
  LOOP
    IF public.phone_repeat_wait_minutes(r.phone) > 0 THEN
      DELETE FROM public.incomplete_orders WHERE id = r.id;
      CONTINUE;
    END IF;

    IF EXISTS (
      SELECT 1 FROM public.orders o
      WHERE regexp_replace(o.customer_phone, E'\\D', '', 'g')
            = regexp_replace(r.phone, E'\\D', '', 'g')
        AND o.created_at >= r.created_at
    ) THEN
      DELETE FROM public.incomplete_orders WHERE id = r.id;
      CONTINUE;
    END IF;

    IF r.items IS NULL OR jsonb_typeof(r.items) <> 'array' OR jsonb_array_length(r.items) = 0 THEN
      CONTINUE;
    END IF;

    SELECT coalesce(sum(
      (coalesce(i->>'price', '0'))::numeric * greatest(1, (coalesce(i->>'quantity', '1'))::numeric)
    ), 0)
    INTO subtotal_calc
    FROM jsonb_array_elements(r.items) AS i;

    fee := coalesce(r.delivery_fee, 0);
    total_calc := coalesce(nullif(r.total, 0), subtotal_calc + fee);

    INSERT INTO public.orders (
      customer_name, customer_phone, customer_address, thana, district, notes,
      subtotal, delivery_fee, discount, total, source, status, payment_method,
      originated_from_incomplete, marketing_source
    ) VALUES (
      coalesce(nullif(btrim(coalesce(r.customer_name, '')), ''), r.phone),
      r.phone, r.customer_address, NULL, r.delivery_zone, r.note,
      subtotal_calc, fee, 0, total_calc, 'incomplete', 'web_pending', 'cod',
      true, 'unknown'
    ) RETURNING id INTO new_id;

    INSERT INTO public.order_items (order_id, product_id, product_name, quantity, price, subtotal)
    SELECT new_id, NULL, coalesce(nullif(btrim(coalesce(i->>'name', '')), ''), 'Item'),
      greatest(1, (coalesce(i->>'quantity', '1'))::int),
      (coalesce(i->>'price', '0'))::numeric,
      (coalesce(i->>'price', '0'))::numeric * greatest(1, (coalesce(i->>'quantity', '1'))::int)
    FROM jsonb_array_elements(r.items) AS i;

    IF to_regclass('public.incomplete_events') IS NOT NULL THEN
      BEGIN
        INSERT INTO public.incomplete_events (phone, event) VALUES (r.phone, 'converted');
      EXCEPTION WHEN OTHERS THEN
        NULL;
      END;
    END IF;

    DELETE FROM public.incomplete_orders WHERE id = r.id;
    promoted := promoted + 1;
  END LOOP;

  RETURN promoted;
END;
$function$;

-- Existing incomplete-origin records must not be displayed as paid-ad orders.
UPDATE public.orders
SET marketing_source = 'unknown'
WHERE source::text = 'incomplete' OR originated_from_incomplete IS TRUE;

UPDATE public.incomplete_orders
SET marketing_source = 'unknown', source_url = NULL
WHERE marketing_source IS DISTINCT FROM 'unknown' OR source_url IS NOT NULL;

-- No Purchase trigger is installed on orders; dispatch_meta_capi_event also
-- independently rejects Purchase unless source='web' and marketing_source='facebook_ads'.
