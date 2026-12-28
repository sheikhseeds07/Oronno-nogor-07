-- Dynamic employee permissions: preserve all existing boolean grants while adding
-- a JSONB registry-backed map for future modules without schema migrations.
ALTER TABLE public.employee_permissions
  ADD COLUMN IF NOT EXISTS permissions_json jsonb NOT NULL DEFAULT '{}'::jsonb;

UPDATE public.employee_permissions
SET permissions_json = jsonb_build_object(
  'dashboard', dashboard,
  'orders', orders,
  'order_import', order_import,
  'products', products,
  'offers', offers,
  'categories', categories,
  'customers', customers,
  'banners', banners,
  'coupons', coupons,
  'landing_pages', landing_pages,
  'employees', employees,
  'order_division', order_division,
  'all_api', all_api,
  'settings', settings,
  'dash_visitors', dash_visitors,
  'dash_web_orders', dash_web_orders,
  'dash_incomplete', dash_incomplete,
  'dash_confirmed_sales', dash_confirmed_sales,
  'dash_stock_alerts', dash_stock_alerts,
  'dash_ads', dash_ads,
  'dash_top_selling', dash_top_selling,
  'dash_employee_perf', dash_employee_perf,
  'dash_stock_control', dash_stock_control,
  'dash_hourly', dash_hourly,
  'customer_care', customer_care
)
WHERE permissions_json = '{}'::jsonb;

CREATE OR REPLACE FUNCTION public.has_permission(_user_id uuid, _module text)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  allowed boolean;
  column_exists boolean;
BEGIN
  IF public.is_admin(_user_id) THEN
    RETURN true;
  END IF;

  IF _module IS NULL OR _module !~ '^[a-z_]+$' THEN
    RETURN false;
  END IF;

  SELECT CASE
    WHEN ep.permissions_json ? _module
      THEN COALESCE((ep.permissions_json ->> _module)::boolean, false)
    ELSE NULL
  END
  INTO allowed
  FROM public.employee_permissions ep
  WHERE ep.user_id = _user_id;

  IF allowed IS NOT NULL THEN
    RETURN allowed;
  END IF;

  -- Compatibility for older modules still backed by dedicated boolean columns.
  SELECT EXISTS (
    SELECT 1
    FROM pg_attribute
    WHERE attrelid = 'public.employee_permissions'::regclass
      AND attname = _module
      AND attnum > 0
      AND NOT attisdropped
  ) INTO column_exists;

  IF NOT column_exists THEN
    RETURN false;
  END IF;

  EXECUTE format(
    'SELECT COALESCE(%I, false) FROM public.employee_permissions WHERE user_id = $1',
    _module
  ) INTO allowed USING _user_id;

  RETURN COALESCE(allowed, false);
END;
$$;

REVOKE ALL ON FUNCTION public.has_permission(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.has_permission(uuid, text) TO anon, authenticated, service_role;
