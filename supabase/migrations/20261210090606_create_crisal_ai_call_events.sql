create table if not exists public.crisal_ai_call_events (
  id uuid primary key default gen_random_uuid(),
  order_id uuid null references public.orders(id) on delete set null,
  invoice_no text null,
  session_id text not null unique,
  outcome text not null,
  post_call_status text null,
  call_disposition text null,
  duration_sec integer null check (duration_sec is null or duration_sec >= 0),
  credits_used numeric null,
  error_reason text null,
  received_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create index if not exists idx_crisal_ai_call_events_order_received
  on public.crisal_ai_call_events (order_id, received_at desc);
create index if not exists idx_crisal_ai_call_events_invoice_received
  on public.crisal_ai_call_events (invoice_no, received_at desc);

alter table public.crisal_ai_call_events enable row level security;
revoke all on table public.crisal_ai_call_events from anon, authenticated;
grant all on table public.crisal_ai_call_events to service_role;

create table if not exists public.crisal_ai_webhook_config (
  id boolean primary key default true check (id),
  webhook_token text not null,
  created_at timestamptz not null default now()
);
alter table public.crisal_ai_webhook_config enable row level security;
revoke all on table public.crisal_ai_webhook_config from anon, authenticated;
grant all on table public.crisal_ai_webhook_config to service_role;

insert into public.crisal_ai_webhook_config (id, webhook_token)
values (true, encode(gen_random_bytes(32), 'hex'))
on conflict (id) do nothing;
