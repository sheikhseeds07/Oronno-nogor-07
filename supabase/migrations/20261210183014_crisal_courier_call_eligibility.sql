alter table public.crisal_ai_webhook_config
  add column if not exists courier_min_delivery_ratio integer not null default 80
  check (courier_min_delivery_ratio between 0 and 100);

alter table public.crisal_ai_webhook_config
  add column if not exists courier_min_parcel_count integer not null default 3
  check (courier_min_parcel_count between 0 and 100);
