-- Only super_admin (CEO) may change the Customer Care landing-page settings.
-- Other site_settings administration remains unchanged.
create or replace function public.guard_customer_care_settings_ceo_only()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if coalesce(new.settings->'customer_care', 'null'::jsonb)
     is distinct from coalesce(old.settings->'customer_care', 'null'::jsonb)
     and not exists (
       select 1
       from public.user_roles ur
       where ur.user_id = auth.uid()
         and ur.role::text = 'super_admin'
     )
  then
    raise exception 'Only CEO can edit Customer Care landing page settings'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists customer_care_settings_ceo_only on public.site_settings;
create trigger customer_care_settings_ceo_only
before update of settings on public.site_settings
for each row execute function public.guard_customer_care_settings_ceo_only();

create or replace function public.guard_customer_care_settings_insert_ceo_only()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if new.settings ? 'customer_care'
     and not exists (
       select 1
       from public.user_roles ur
       where ur.user_id = auth.uid()
         and ur.role::text = 'super_admin'
     )
  then
    raise exception 'Only CEO can create Customer Care landing page settings'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists customer_care_settings_insert_ceo_only on public.site_settings;
create trigger customer_care_settings_insert_ceo_only
before insert on public.site_settings
for each row execute function public.guard_customer_care_settings_insert_ceo_only();
