create or replace function public.dashboard_business_performance_trend(
  p_from timestamptz,
  p_to timestamptz
)
returns table(day text, orders bigint, sales numeric)
language sql
stable
security invoker
set search_path = ''
as $function$
  with eligible_orders as (
    select o.id, o.created_at as order_created_at, o.total
    from public.orders o
    where o.created_at >= p_from
      and o.created_at <= p_to
      and lower(o.status::text) in ('pending', 'rts', 'shipped', 'delivered', 'pending_return', 'returned', 'partial')
    union all
    select d.id, d.original_created_at as order_created_at, d.total
    from public.deleted_orders d
    where d.original_created_at >= p_from
      and d.original_created_at <= p_to
      and lower(d.original_status) in ('pending', 'rts', 'shipped', 'delivered', 'pending_return', 'returned', 'partial')
      and not exists (
        select 1 from public.orders o
        where o.id = d.id
          and o.created_at >= p_from
          and o.created_at <= p_to
      )
  )
  select
    to_char((e.order_created_at at time zone 'Asia/Dhaka')::date, 'YYYY-MM-DD'),
    count(*)::bigint,
    round(coalesce(sum(e.total), 0), 2)
  from eligible_orders e
  group by (e.order_created_at at time zone 'Asia/Dhaka')::date
  order by (e.order_created_at at time zone 'Asia/Dhaka')::date;
$function$;

revoke all on function public.dashboard_business_performance_trend(timestamptz, timestamptz) from public;
revoke all on function public.dashboard_business_performance_trend(timestamptz, timestamptz) from anon;
revoke all on function public.dashboard_business_performance_trend(timestamptz, timestamptz) from authenticated;
grant execute on function public.dashboard_business_performance_trend(timestamptz, timestamptz) to service_role;
