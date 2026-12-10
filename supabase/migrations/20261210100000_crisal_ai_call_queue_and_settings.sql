alter table public.crisal_ai_webhook_config
  add column if not exists api_token text,
  add column if not exists auto_call_enabled boolean not null default false,
  add column if not exists first_call_delay_minutes integer not null default 1 check (first_call_delay_minutes between 1 and 60),
  add column if not exists max_attempts integer not null default 1 check (max_attempts between 1 and 5),
  add column if not exists retry_interval_minutes integer not null default 15 check (retry_interval_minutes between 5 and 120),
  add column if not exists ai_script text not null default 'আসসালামু আলাইকুম। আমি শেখ সিডস থেকে বলছি। আপনি কি আপনার অর্ডারটি কনফার্ম করছেন?',
  add column if not exists enabled_at timestamptz;

create table if not exists public.crisal_ai_call_queue (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  invoice_no text,
  status text not null default 'pending' check (status in ('pending','sending','queued','completed','retry','failed','skipped')),
  attempts integer not null default 0 check (attempts >= 0),
  next_attempt_at timestamptz not null default now(),
  session_id text unique,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(order_id)
);

create index if not exists idx_crisal_ai_call_queue_due
  on public.crisal_ai_call_queue(status, next_attempt_at)
  where status in ('pending','retry');

alter table public.crisal_ai_call_queue enable row level security;
revoke all on public.crisal_ai_call_queue from anon, authenticated;
grant all on public.crisal_ai_call_queue to service_role;

comment on table public.crisal_ai_call_queue is 'Private queue for Crisal AI order confirmation; does not modify orders.status.';
comment on column public.crisal_ai_webhook_config.api_token is 'Server-only Crisal API bearer token; never returned to browser.';
