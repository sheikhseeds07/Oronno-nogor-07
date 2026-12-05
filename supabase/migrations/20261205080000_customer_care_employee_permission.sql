-- Give Customer Care its own employee permission. Existing All APIs users retain access.
alter table public.employee_permissions
  add column if not exists customer_care boolean not null default false;

update public.employee_permissions
set customer_care = true
where all_api = true and customer_care = false;

drop policy if exists customer_care_admin_read on public.customer_care_complaints;
create policy customer_care_admin_read on public.customer_care_complaints
  for select to authenticated
  using (public.is_admin((select auth.uid())) or public.has_permission((select auth.uid()), 'customer_care'));

drop policy if exists customer_care_admin_update on public.customer_care_complaints;
create policy customer_care_admin_update on public.customer_care_complaints
  for update to authenticated
  using (public.is_admin((select auth.uid())) or public.has_permission((select auth.uid()), 'customer_care'))
  with check (public.is_admin((select auth.uid())) or public.has_permission((select auth.uid()), 'customer_care'));

notify pgrst, 'reload schema';
