CREATE OR REPLACE FUNCTION public.get_site_block_status(
  p_ip text DEFAULT NULL::text,
  p_device_id text DEFAULT NULL::text,
  p_customer_id uuid DEFAULT NULL::uuid
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_device_id text := nullif(trim(coalesce(p_device_id, '')), '');
BEGIN
  IF v_device_id IS NOT NULL AND char_length(v_device_id) BETWEEN 6 AND 80
     AND public.is_blocked_device(v_device_id) THEN
    RETURN true;
  END IF;
  IF p_customer_id IS NOT NULL AND v_user_id = p_customer_id THEN
    IF v_device_id IS NOT NULL AND char_length(v_device_id) BETWEEN 6 AND 80 THEN
      INSERT INTO public.customer_devices (customer_id, device_id, last_seen_at)
      VALUES (p_customer_id, v_device_id, now())
      ON CONFLICT (customer_id, device_id)
      DO UPDATE SET last_seen_at = excluded.last_seen_at
      WHERE public.customer_devices.last_seen_at IS NULL
         OR public.customer_devices.last_seen_at < now() - interval '5 minutes';
    END IF;
    IF EXISTS (SELECT 1 FROM public.customer_profiles cp WHERE cp.id = p_customer_id AND cp.is_blocked IS TRUE) THEN
      RETURN true;
    END IF;
  ELSIF p_customer_id IS NOT NULL
    AND v_device_id IS NOT NULL
    AND EXISTS (SELECT 1 FROM public.customer_devices cd WHERE cd.customer_id = p_customer_id AND cd.device_id = v_device_id)
    AND EXISTS (SELECT 1 FROM public.customer_profiles cp WHERE cp.id = p_customer_id AND cp.is_blocked IS TRUE) THEN
    RETURN true;
  END IF;
  IF v_device_id IS NOT NULL AND char_length(v_device_id) BETWEEN 6 AND 80
    AND EXISTS (
      SELECT 1 FROM public.customer_devices cd
      JOIN public.customer_profiles cp ON cp.id = cd.customer_id
      WHERE cd.device_id = v_device_id AND cp.is_blocked IS TRUE
    ) THEN
    RETURN true;
  END IF;
  RETURN false;
END;
$function$;
