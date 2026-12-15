-- Allow administrator-configured numeric thresholds without arbitrary UI-era caps.
-- Keep only the logical lower bounds and the percentage's natural 0..100 range.
alter table public.crisal_ai_webhook_config
  alter column first_call_delay_minutes set default 0;

alter table public.crisal_ai_webhook_config
  drop constraint if exists crisal_ai_webhook_config_first_call_delay_minutes_check,
  drop constraint if exists crisal_ai_webhook_config_max_attempts_check,
  drop constraint if exists crisal_ai_webhook_config_retry_interval_minutes_check,
  drop constraint if exists crisal_ai_webhook_config_courier_min_parcel_count_check,
  drop constraint if exists crisal_ai_webhook_config_courier_min_delivery_ratio_check;

alter table public.crisal_ai_webhook_config
  add constraint crisal_ai_webhook_config_first_call_delay_minutes_check
    check (first_call_delay_minutes >= 0),
  add constraint crisal_ai_webhook_config_max_attempts_check
    check (max_attempts >= 1),
  add constraint crisal_ai_webhook_config_retry_interval_minutes_check
    check (retry_interval_minutes >= 1),
  add constraint crisal_ai_webhook_config_courier_min_parcel_count_check
    check (courier_min_parcel_count >= 0),
  add constraint crisal_ai_webhook_config_courier_min_delivery_ratio_check
    check (courier_min_delivery_ratio between 0 and 100);
