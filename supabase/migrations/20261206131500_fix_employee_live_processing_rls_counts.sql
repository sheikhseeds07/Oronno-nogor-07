create or replace function public.get_employee_live_processing_counts()
returns table (
  user_id uuid,
  name text,
  live_processing bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_is_admin boolean;
  v_has_permission boolean;
begin
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select exists (
    select 1
    from public.user_roles ur
    where ur.user_id = v_user_id
      and ur.role in ('admin', 'super_admin')
  ) into v_is_admin;

  select exists (
    select 1
    from public.employee_permissions ep
    where ep.user_id = v_user_id
      and (ep.dash_employee_perf is true or ep.dashboard_employee_performance is true)
  ) into v_has_permission;

  if not v_is_admin and not v_has_permission then
    raise exception 'Employee performance permission required' using errcode = '42501';
  end if;

  return query
    select e.user_id, coalesce(e.name, 'Unknown')::text, count(o.id)::bigint
    from public.employees e
    left join public.orders o
      on o.assigned_to = e.user_id
     and o.status = 'web_pending'
    where e.is_active is true
    group by e.user_id, e.name
    order by e.name;
end;
$function$;

revoke all on function public.get_employee_live_processing_counts() from public;
revoke all on function public.get_employee_live_processing_counts() from anon;
grant execute on function public.get_employee_live_processing_counts() to authenticated;