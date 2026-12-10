alter table public.crisal_ai_call_queue
  add column if not exists manual_override boolean not null default false;
