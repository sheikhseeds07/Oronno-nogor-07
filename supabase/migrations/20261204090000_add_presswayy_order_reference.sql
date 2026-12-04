alter table public.orders
  add column if not exists presswayy_reference text;

create unique index if not exists orders_presswayy_reference_uidx
  on public.orders (presswayy_reference)
  where presswayy_reference is not null;
