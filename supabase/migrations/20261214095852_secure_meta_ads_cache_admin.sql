grant select, insert, update, delete on public.meta_ads_cache to authenticated;

create policy "meta_ads_cache_admin_access"
on public.meta_ads_cache
for all
to authenticated
using (public.is_admin((select auth.uid())))
with check (public.is_admin((select auth.uid())));
