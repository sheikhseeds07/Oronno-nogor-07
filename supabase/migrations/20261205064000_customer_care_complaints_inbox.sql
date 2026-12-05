create table if not exists public.customer_care_complaints (
  id uuid primary key default gen_random_uuid(),
  complaint_no bigint generated always as identity unique,
  customer_name text not null check (char_length(trim(customer_name)) between 2 and 120),
  phone text not null check (char_length(trim(phone)) between 7 and 24),
  order_id text,
  address text not null check (char_length(trim(address)) between 3 and 500),
  category text not null check (char_length(trim(category)) between 2 and 120),
  details text not null check (char_length(trim(details)) between 5 and 5000),
  attachments jsonb not null default '[]'::jsonb check (jsonb_typeof(attachments) = 'array' and jsonb_array_length(attachments) <= 5),
  status text not null default 'Processing' check (status in ('Processing','Hold','Complete')),
  admin_notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.customer_care_complaints enable row level security;
grant select, update on public.customer_care_complaints to authenticated;
create policy customer_care_admin_read on public.customer_care_complaints
  for select to authenticated
  using (public.is_admin((select auth.uid())) or public.has_permission((select auth.uid()), 'all_api'));
create policy customer_care_admin_update on public.customer_care_complaints
  for update to authenticated
  using (public.is_admin((select auth.uid())) or public.has_permission((select auth.uid()), 'all_api'))
  with check (public.is_admin((select auth.uid())) or public.has_permission((select auth.uid()), 'all_api'));
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('customer-care-media', 'customer-care-media', false, 26214400,
  array['image/jpeg','image/png','image/webp','image/gif','video/mp4','video/webm','video/quicktime','video/x-m4v'])
on conflict (id) do update set public = false, file_size_limit = 26214400,
  allowed_mime_types = excluded.allowed_mime_types;
create policy customer_care_media_admin_read on storage.objects
  for select to authenticated
  using (bucket_id = 'customer-care-media' and
    (public.is_admin((select auth.uid())) or public.has_permission((select auth.uid()), 'all_api')));
