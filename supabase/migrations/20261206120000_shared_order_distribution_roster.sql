-- Shared Order Division roster and settings.
-- SECURITY DEFINER is narrowly scoped: both RPCs validate auth.uid() and
-- require CEO or the order_division employee permission before reading/writing.

create or replace function public.get_order_distribution_snapshot()
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_user_id uuid := auth.uid();
  v_allowed boolean := false;
  v_members jsonb;
  v_settings jsonb;
begin
  if v_user_id is null then raise exception 'Unauthorized'; end if;
  select exists (select 1 from public.user_roles ur where ur.user_id=v_user_id and ur.role='super_admin')
    or exists (select 1 from public.employee_permissions ep where ep.user_id=v_user_id and ep.order_division is true)
    into v_allowed;
  if not v_allowed then raise exception 'Unauthorized'; end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'user_id', e.user_id,
    'name', coalesce(nullif(e.name, ''), odm.name, 'Employee'),
    'enabled', coalesce(odm.enabled, false),
    'position', coalesce(odm.position, 999999)
  ) order by coalesce(odm.position, 999999), e.name), '[]'::jsonb)
  into v_members
  from public.employees e
  left join public.order_distribution_members odm on odm.user_id=e.user_id
  where e.is_active is true and e.user_id is not null
    and exists (select 1 from public.user_roles ur where ur.user_id=e.user_id and ur.role in ('employee','admin'));

  select coalesce(jsonb_object_agg(k,v), '{}'::jsonb) into v_settings
  from (
    select key k, value v from public.site_settings ss
    cross join lateral jsonb_each(coalesce(ss.settings,'{}'::jsonb))
    order by ss.updated_at asc
  ) s;

  return jsonb_build_object(
    'members', v_members,
    'enabled', coalesce((v_settings->>'order_distribution_enabled')::boolean,false),
    'includeIncomplete', coalesce((v_settings->>'order_distribution_include_incomplete')::boolean,true)
  );
end;
$$;
revoke all on function public.get_order_distribution_snapshot() from public;
grant execute on function public.get_order_distribution_snapshot() to authenticated;

create or replace function public.save_order_distribution_settings(p_members jsonb, p_enabled boolean, p_include_incomplete boolean)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_user_id uuid := auth.uid();
  v_allowed boolean := false;
  v_settings jsonb;
  v_now timestamptz := now();
begin
  if v_user_id is null then raise exception 'Unauthorized'; end if;
  select exists (select 1 from public.user_roles ur where ur.user_id=v_user_id and ur.role='super_admin')
    or exists (select 1 from public.employee_permissions ep where ep.user_id=v_user_id and ep.order_division is true)
    into v_allowed;
  if not v_allowed then raise exception 'Unauthorized'; end if;
  if jsonb_typeof(p_members) <> 'array' then raise exception 'Invalid employee list'; end if;

  if exists (
    select 1 from jsonb_to_recordset(p_members) as m(user_id uuid,name text,enabled boolean,position integer)
    where m.user_id is null or m.name is null or m.enabled is null or m.position is null
      or not exists (
        select 1 from public.employees e where e.user_id=m.user_id and e.is_active is true
          and exists (select 1 from public.user_roles ur where ur.user_id=e.user_id and ur.role in ('employee','admin'))
      )
  ) then raise exception 'Employee list contains an inactive or invalid employee'; end if;

  insert into public.order_distribution_members(user_id,name,enabled,position,updated_at)
  select user_id,name,enabled,position,v_now
  from jsonb_to_recordset(p_members) as m(user_id uuid,name text,enabled boolean,position integer)
  on conflict (user_id) do update set name=excluded.name,enabled=excluded.enabled,position=excluded.position,updated_at=excluded.updated_at;

  select coalesce(jsonb_object_agg(k,v), '{}'::jsonb) into v_settings
  from (
    select key k,value v from public.site_settings ss
    cross join lateral jsonb_each(coalesce(ss.settings,'{}'::jsonb))
    order by ss.updated_at asc
  ) s;
  v_settings := v_settings || jsonb_build_object('order_distribution_enabled',p_enabled,'order_distribution_include_incomplete',p_include_incomplete);
  if exists(select 1 from public.site_settings) then
    update public.site_settings set settings=v_settings,updated_at=v_now;
  else
    insert into public.site_settings(settings,updated_at) values(v_settings,v_now);
  end if;
  return jsonb_build_object('ok',true);
end;
$$;
revoke all on function public.save_order_distribution_settings(jsonb,boolean,boolean) from public;
grant execute on function public.save_order_distribution_settings(jsonb,boolean,boolean) to authenticated;
