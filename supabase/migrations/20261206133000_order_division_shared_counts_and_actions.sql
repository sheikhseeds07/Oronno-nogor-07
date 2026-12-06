-- Permission-checked Order Division reads and reassignment for all authorized employees.
create or replace function public.get_order_assignment_counts(p_user_ids uuid[])
returns jsonb language plpgsql security definer set search_path=public,auth as $$
declare v_uid uuid:=auth.uid(); v_allowed boolean; v_result jsonb;
begin
 if v_uid is null then raise exception 'Unauthorized'; end if;
 select exists(select 1 from public.user_roles where user_id=v_uid and role='super_admin')
 or exists(select 1 from public.employee_permissions where user_id=v_uid and order_division is true) into v_allowed;
 if not v_allowed then raise exception 'Unauthorized'; end if;
 select coalesce(jsonb_object_agg(x.user_id::text,x.cnt),'{}'::jsonb) into v_result
 from (select u.user_id,count(o.id)::integer cnt from unnest(coalesce(p_user_ids,'{}'::uuid[])) u(user_id)
 left join public.orders o on o.assigned_to=u.user_id and o.status='web_pending' group by u.user_id) x;
 return v_result;
end; $$;

create or replace function public.get_order_division_assigned_orders(p_user_id uuid)
returns jsonb language plpgsql security definer set search_path=public,auth as $$
declare v_uid uuid:=auth.uid(); v_allowed boolean; v_result jsonb;
begin
 if v_uid is null then raise exception 'Unauthorized'; end if;
 select exists(select 1 from public.user_roles where user_id=v_uid and role='super_admin')
 or exists(select 1 from public.employee_permissions where user_id=v_uid and order_division is true) into v_allowed;
 if not v_allowed then raise exception 'Unauthorized'; end if;
 if not exists(select 1 from public.employees e where e.user_id=p_user_id and e.is_active is true
 and exists(select 1 from public.user_roles ur where ur.user_id=e.user_id and ur.role in ('employee','admin'))) then
 raise exception 'Selected employee is not active'; end if;
 select coalesce(jsonb_agg(to_jsonb(q) order by q.created_at desc),'[]'::jsonb) into v_result
 from (select id,invoice_no,customer_name,customer_phone,total,status,created_at,assigned_to
 from public.orders where assigned_to=p_user_id and status='web_pending' order by created_at desc limit 500) q;
 return v_result;
end; $$;

create or replace function public.bulk_reassign_order_division_orders(p_order_ids uuid[],p_target_user_id uuid)
returns jsonb language plpgsql security definer set search_path=public,auth as $$
declare v_uid uuid:=auth.uid(); v_allowed boolean; v_count integer;
begin
 if v_uid is null then raise exception 'Unauthorized'; end if;
 select exists(select 1 from public.user_roles where user_id=v_uid and role='super_admin')
 or exists(select 1 from public.employee_permissions where user_id=v_uid and order_division is true) into v_allowed;
 if not v_allowed then raise exception 'Unauthorized'; end if;
 if not exists(select 1 from public.employees e where e.user_id=p_target_user_id and e.is_active is true
 and exists(select 1 from public.user_roles ur where ur.user_id=e.user_id and ur.role in ('employee','admin'))) then
 raise exception 'Selected employee is not active'; end if;
 if coalesce(array_length(p_order_ids,1),0)=0 then raise exception 'No orders selected'; end if;
 update public.orders set assigned_to=p_target_user_id,updated_at=now()
 where id=any(p_order_ids) and status='web_pending';
 get diagnostics v_count=row_count;
 return jsonb_build_object('ok',true,'count',v_count);
end; $$;

revoke all on function public.get_order_assignment_counts(uuid[]) from public;
revoke all on function public.get_order_division_assigned_orders(uuid) from public;
revoke all on function public.bulk_reassign_order_division_orders(uuid[],uuid) from public;
grant execute on function public.get_order_assignment_counts(uuid[]) to authenticated;
grant execute on function public.get_order_division_assigned_orders(uuid) to authenticated;
grant execute on function public.bulk_reassign_order_division_orders(uuid[],uuid) to authenticated;

-- Explicit key predicate prevents broad-update guards from rejecting the settings write.
create or replace function public.save_order_distribution_settings(p_members jsonb,p_enabled boolean,p_include_incomplete boolean)
returns jsonb language plpgsql security definer set search_path=public,auth as $$
declare v_uid uuid:=auth.uid(); v_allowed boolean; v_settings jsonb; v_now timestamptz:=now();
begin
 if v_uid is null then raise exception 'Unauthorized'; end if;
 select exists(select 1 from public.user_roles where user_id=v_uid and role='super_admin')
 or exists(select 1 from public.employee_permissions where user_id=v_uid and order_division is true) into v_allowed;
 if not v_allowed then raise exception 'Unauthorized'; end if;
 if jsonb_typeof(p_members)<>'array' then raise exception 'Invalid employee list'; end if;
 if exists(select 1 from jsonb_to_recordset(p_members) as m(user_id uuid,name text,enabled boolean,position integer)
 where m.user_id is null or m.name is null or m.enabled is null or m.position is null
 or not exists(select 1 from public.employees e where e.user_id=m.user_id and e.is_active is true
 and exists(select 1 from public.user_roles ur where ur.user_id=e.user_id and ur.role in ('employee','admin'))))
 then raise exception 'Employee list contains an inactive or invalid employee'; end if;
 insert into public.order_distribution_members(user_id,name,enabled,position,updated_at)
 select user_id,name,enabled,position,v_now from jsonb_to_recordset(p_members) as m(user_id uuid,name text,enabled boolean,position integer)
 on conflict(user_id) do update set name=excluded.name,enabled=excluded.enabled,position=excluded.position,updated_at=excluded.updated_at;
 select coalesce(jsonb_object_agg(k,v),'{}'::jsonb) into v_settings from
 (select key k,value v from public.site_settings ss cross join lateral jsonb_each(coalesce(ss.settings,'{}'::jsonb)) order by ss.updated_at asc) s;
 v_settings:=v_settings||jsonb_build_object('order_distribution_enabled',p_enabled,'order_distribution_include_incomplete',p_include_incomplete);
 if exists(select 1 from public.site_settings) then
 update public.site_settings set settings=v_settings,updated_at=v_now where id is not null;
 else insert into public.site_settings(settings,updated_at) values(v_settings,v_now); end if;
 return jsonb_build_object('ok',true);
end; $$;
revoke all on function public.save_order_distribution_settings(jsonb,boolean,boolean) from public;
grant execute on function public.save_order_distribution_settings(jsonb,boolean,boolean) to authenticated;
