alter table public.crisal_ai_call_events
  add column if not exists recording_url text,
  add column if not exists transcript_url text;
