CREATE OR REPLACE FUNCTION public.dashboard_egress_summary(p_from timestamp with time zone, p_to timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_result jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_staff(auth.uid()) THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  WITH o AS (
    SELECT id, source::text source, status::text status, total, created_at, created_by, assigned_to, confirmed_at, confirmed_by,
           coalesce(originated_from_import, false) originated_from_import
    FROM public.orders WHERE created_at BETWEEN p_from AND p_to
  ),
  d AS (
    SELECT id, (order_data->>'source')::text source, original_status::text status, total, original_created_at created_at,
           NULL::uuid created_by, NULL::uuid assigned_to,
           nullif(order_data->>'confirmed_at', '')::timestamptz confirmed_at,
           nullif(order_data->>'confirmed_by', '')::uuid confirmed_by,
           coalesce((order_data->>'originated_from_import')::boolean, false) originated_from_import
    FROM public.deleted_orders WHERE original_created_at BETWEEN p_from AND p_to
  ),
  a AS (
    SELECT * FROM o
    UNION ALL
    SELECT d.* FROM d WHERE NOT EXISTS (SELECT 1 FROM o WHERE o.id = d.id)
  ),
  r AS (SELECT * FROM a WHERE lower(coalesce(source::text, '')) <> 'incomplete'),
  w AS (SELECT * FROM r WHERE lower(coalesce(source::text, '')) = 'web' AND originated_from_import = false),
  i AS (SELECT * FROM a WHERE lower(coalesce(source::text, '')) = 'incomplete'),
  c AS (SELECT * FROM r WHERE lower(coalesce(status::text, '')) IN ('pending','rts','shipped','delivered','pending_return','returned','partial')),
  p AS (SELECT o.* FROM public.orders o WHERE o.status = 'web_pending'::public.order_status AND lower(coalesce(o.source::text, '')) = 'web' AND coalesce(o.originated_from_import, false) = false),
  x AS (SELECT * FROM w WHERE lower(coalesce(status::text, '')) IN ('cancelled','canceled')),
  ic AS (
    SELECT coalesce(sum(oi.quantity * coalesce(pr.cost, 0)), 0) v
    FROM public.order_items oi
    JOIN c ON c.id = oi.order_id
    LEFT JOIN public.products pr ON pr.id = oi.product_id
  ),
  confirmed_events AS (
    SELECT DISTINCT ae.order_id
    FROM public.order_action_events ae
    WHERE ae.action = 'confirm' AND ae.created_at BETWEEN p_from AND p_to
  ),
  b AS (
    SELECT (array_agg(oi.product_id) FILTER (WHERE oi.product_id IS NOT NULL))[1] product_id,
           max(oi.product_name) product_name, sum(oi.quantity) units, sum(oi.subtotal) revenue
    FROM public.order_items oi
    JOIN confirmed_events ce ON ce.order_id = oi.order_id
    GROUP BY oi.product_name
    ORDER BY units DESC, revenue DESC, product_name
  ),
  s AS (
    SELECT coalesce(source::text, 'unknown') source, count(*) count, coalesce(sum(total), 0) revenue
    FROM a GROUP BY 1 ORDER BY count DESC
  ),
  dy AS (
    SELECT to_char(created_at AT TIME ZONE 'Asia/Dhaka', 'YYYY-MM-DD') day_key,
      count(*) FILTER (WHERE lower(coalesce(source::text, '')) = 'web' AND originated_from_import = false) created,
      count(*) FILTER (WHERE lower(coalesce(source::text, '')) = 'web' AND originated_from_import = false AND lower(coalesce(status::text, '')) IN ('web_pending','processing')) processing,
      count(*) FILTER (WHERE lower(coalesce(source::text, '')) = 'web' AND originated_from_import = false AND lower(coalesce(status::text, '')) IN ('pending','rts','shipped','delivered','pending_return','returned','partial')) confirmed,
      count(*) FILTER (WHERE lower(coalesce(source::text, '')) = 'web' AND originated_from_import = false AND lower(coalesce(status::text, '')) IN ('cancelled','canceled')) cancelled
    FROM a GROUP BY 1 ORDER BY 1
  ),
  hr AS (
    SELECT extract(hour FROM created_at AT TIME ZONE 'Asia/Dhaka')::int hour_key,
      count(*) FILTER (WHERE lower(coalesce(source::text, '')) = 'web' AND originated_from_import = false) orders
    FROM a GROUP BY 1
  ),
  ev AS (
    SELECT ae.order_id, ae.actor_id, ae.action, ae.created_at
    FROM public.order_action_events ae WHERE ae.created_at BETWEEN p_from AND p_to
  ),
  ep AS (
    SELECT e.user_id, e.name,
      count(*) FILTER (WHERE ev.action = 'confirm') confirmed,
      count(*) FILTER (WHERE ev.action = 'cancel') cancelled,
      count(*) FILTER (WHERE ev.action IN ('confirm','cancel')) total
    FROM public.employees e
    LEFT JOIN ev ON ev.actor_id = e.user_id
    WHERE e.is_active = true
    GROUP BY e.user_id, e.name
    ORDER BY confirmed DESC
  )
  SELECT jsonb_build_object(
    'real', jsonb_build_object(
      'created', (SELECT count(*) FROM public.dashboard_web_order_history h WHERE h.first_counted_at BETWEEN p_from AND p_to),
      'total', (SELECT count(*) FROM public.dashboard_web_order_history h WHERE h.first_counted_at BETWEEN p_from AND p_to),
      'processing', (SELECT count(*) FROM p),
      'approved', (SELECT count(*) FROM w WHERE lower(coalesce(status::text, '')) IN ('pending','rts','shipped','delivered','pending_return','returned','partial')),
      'pending', (SELECT count(*) FROM p),
      'cancelled', (SELECT count(*) FROM x),
      'revenue', (SELECT coalesce(sum(total), 0) FROM c),
      'allRevenue', (SELECT coalesce(sum(total), 0) FROM w)
    ),
    'webOrders', jsonb_build_object(
      'total', (SELECT count(*) FROM public.dashboard_web_order_history h WHERE h.first_counted_at BETWEEN p_from AND p_to),
      'confirmed', (SELECT count(*) FROM w WHERE lower(coalesce(status::text, '')) IN ('pending','rts','shipped','delivered','pending_return','returned','partial')),
      'processing', (SELECT count(*) FROM p),
      'cancelled', (SELECT count(*) FROM x)
    ),
    'incompleteOrders', jsonb_build_object(
      'total', (SELECT count(*) FROM i),
      'confirmed', (SELECT count(*) FROM i WHERE lower(coalesce(status::text, '')) IN ('pending','rts','shipped','delivered','pending_return','returned','partial')),
      'processing', (SELECT count(*) FROM i WHERE lower(coalesce(status::text, '')) IN ('web_pending','processing')),
      'cancelled', (SELECT count(*) FROM i WHERE lower(coalesce(status::text, '')) IN ('cancelled','canceled')),
      'active', (SELECT count(*) FROM i WHERE lower(coalesce(status::text, '')) NOT IN ('cancelled','canceled'))
    ),
    'profit', jsonb_build_object('grossSales', (SELECT coalesce(sum(total), 0) FROM c), 'productCost', (SELECT v FROM ic)),
    'sourceBreakdown', coalesce((SELECT jsonb_agg(to_jsonb(s)) FROM s), '[]'::jsonb),
    'daily', coalesce((SELECT jsonb_agg(to_jsonb(dy)) FROM dy), '[]'::jsonb),
    'hourly', coalesce((SELECT jsonb_agg(jsonb_build_object('hour', hour_key, 'orders', orders)) FROM hr), '[]'::jsonb),
    'employeePerformance', coalesce((SELECT jsonb_agg(to_jsonb(ep)) FROM ep), '[]'::jsonb),
    'bestSelling', coalesce((SELECT jsonb_agg(to_jsonb(b)) FROM b), '[]'::jsonb)
  ) INTO v_result;

  RETURN v_result;
END;
$function$
;
