-- UddoktaPay advance payment (50 BDT default) for COD orders.
alter table public.orders add column if not exists advance_amount numeric not null default 0;
alter table public.orders add column if not exists advance_payment_status text;
alter table public.orders add column if not exists advance_invoice_id text;
alter table public.orders add column if not exists advance_transaction_id text;
alter table public.orders add column if not exists courier_history jsonb;

create table if not exists public.advance_payments (
  id uuid primary key default gen_random_uuid(),
  intent_id uuid,
  include_nutrimix boolean not null default false,
  home_checkout boolean not null default false,
  customer_name text,
  customer_phone text not null,
  customer_email text,
  amount numeric not null default 50,
  total_amount numeric,
  status text not null default 'pending',
  invoice_id text unique,
  transaction_id text,
  payment_method text,
  order_id uuid,
  courier_history jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  paid_at timestamptz
);
create index if not exists advance_payments_phone_idx on public.advance_payments(customer_phone, created_at desc);
create index if not exists advance_payments_status_idx on public.advance_payments(status, created_at desc);
alter table public.advance_payments enable row level security;
-- No public policies: only service-role server code reads/writes payments.

insert into public.integrations (name, is_active, config)
values ('uddoktapay', false, '{"base_url":"https://sheikhseeds.paymently.io/api","api_key":"","advance_amount":50}'::jsonb)
on conflict (name) do nothing;
