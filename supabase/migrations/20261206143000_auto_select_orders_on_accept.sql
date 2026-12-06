-- Allow the recipient to accept without manual selection: automatically lock and
-- transfer up to the requested number of their oldest Web Pending orders.
create or replace function public.respond_employee_order_request(p_request_id uuid,p_accept boolean,p_order_ids uuid[] default '{}')
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_req public.employee_order_requests%rowtype;
  v_ids uuid[] := coalesce(p_order_ids,'{}'::uuid[]);
  v_count integer;
  v_updated integer;
begin
  if v_uid is null then raise exception 'Authentication required' using errcode='42501'; end if;
  if not exists(select 1 from public.user_roles r join public.employees e on e.user_id=r.user_id where r.user_id=v_uid and r.role='employee' and e.is_active is true) then raise exception 'সক্রিয় এমপ্লয়ি অ্যাকাউন্ট প্রয়োজন' using errcode='42501'; end if;
  select * into v_req from public.employee_order_requests where id=p_request_id for update;
  if not found then raise exception 'রিকোয়েস্ট পাওয়া যায়নি'; end if;
  if v_req.recipient_id<>v_uid then raise exception 'এই রিকোয়েস্টের উত্তর দেওয়ার অনুমতি নেই' using errcode='42501'; end if;
  if v_req.status<>'pending' then raise exception 'এই রিকোয়েস্টের উত্তর আগেই দেওয়া হয়েছে'; end if;
  if not p_accept then
    update public.employee_order_requests set status='rejected',responded_at=now() where id=p_request_id;
    return 0;
  end if;
  if cardinality(v_ids)=0 then
    select coalesce(array_agg(picked.id order by picked.created_at,picked.id),'{}'::uuid[]) into v_ids
    from (select o.id,o.created_at from public.orders o where o.assigned_to=v_uid and o.status::text='web_pending'
      order by o.created_at,o.id limit v_req.requested_count for update skip locked) picked;
  end if;
  v_count:=cardinality(v_ids);
  if v_count<1 then raise exception 'আপনার Web Pending-এ স্থানান্তরের মতো কোনো অর্ডার নেই'; end if;
  if v_count>v_req.requested_count then raise exception 'অনুরোধকৃত সংখ্যার বেশি অর্ডার নির্বাচন করা যাবে না'; end if;
  if (select count(distinct x) from unnest(v_ids) x)<>v_count then raise exception 'একই অর্ডার একাধিকবার নির্বাচন করা হয়েছে'; end if;
  perform 1 from public.orders o where o.id=any(v_ids) and o.assigned_to=v_uid and o.status::text='web_pending' for update;
  get diagnostics v_updated = row_count;
  if v_updated<>v_count then raise exception 'নির্বাচিত কিছু অর্ডার আর আপনার Web Pending-এ নেই। তালিকা রিফ্রেশ করে আবার নির্বাচন করুন'; end if;
  update public.orders set assigned_to=v_req.requester_id where id=any(v_ids) and assigned_to=v_uid and status::text='web_pending';
  get diagnostics v_updated = row_count;
  if v_updated<>v_count then raise exception 'সব অর্ডার স্থানান্তর করা যায়নি'; end if;
  update public.employee_order_requests set status='accepted',order_ids=v_ids,responded_at=now() where id=p_request_id;
  return v_count;
end; $$;
revoke all on function public.respond_employee_order_request(uuid,boolean,uuid[]) from public,anon;
grant execute on function public.respond_employee_order_request(uuid,boolean,uuid[]) to authenticated,service_role;