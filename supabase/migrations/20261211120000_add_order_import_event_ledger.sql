create table if not exists public.order_import_events (
  order_id uuid primary key,
  imported_at timestamptz not null default now()
);

create index if not exists order_import_events_imported_at_idx
  on public.order_import_events (imported_at);

alter table public.order_import_events enable row level security;

revoke all on table public.order_import_events from public, anon, authenticated;
grant select, insert on table public.order_import_events to service_role;

-- Backfill imported orders that are still live or present in the deleted-order archive.
insert into public.order_import_events (order_id, imported_at)
select o.id, o.created_at
from public.orders o
where coalesce(o.originated_from_import, false)
   or coalesce(o.notes, '') ~* '(^|[[:space:]])Ref[[:space:]]*:'
union
select d.id, d.original_created_at
from public.deleted_orders d
where coalesce(nullif(d.order_data->>'originated_from_import', '')::boolean, false)
   or coalesce(d.order_data->>'notes', '') ~* '(^|[[:space:]])Ref[[:space:]]*:'
on conflict (order_id) do nothing;
