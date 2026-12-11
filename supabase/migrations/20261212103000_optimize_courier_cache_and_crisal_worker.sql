-- Preserve every successful courier lookup indefinitely per normalized phone.
-- A valid response with zero courier records is still a completed lookup.
update public.courier_history_cache
set expires_at = 'infinity'::timestamptz
where configured = true
  and error is null
  and steadfast_source = 'hoorin-all-couriers-v4';

-- Keep the one-minute scheduler, but invoke the Edge Function only while work exists.
-- Auto calls require the feature to be configured; manually queued due calls still run
-- when auto_call_enabled is false. No admin toggle or feature state is changed.
do $$
begin
  if exists (select 1 from cron.job where jobname = 'crisal-ai-order-poll') then
    perform cron.unschedule(
      (select jobid from cron.job where jobname = 'crisal-ai-order-poll' limit 1)
    );
  end if;

  perform cron.schedule(
    'crisal-ai-order-poll',
    '* * * * *',
    $job$
      select net.http_post(
        url := 'https://frtzlibogmethppqmhtr.supabase.co/functions/v1/crisal-ai-webhook',
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'x-crisal-worker-token',
          (select decrypted_secret from vault.decrypted_secrets where name = 'crisal_ai_worker_token' limit 1)
        ),
        body := '{}'::jsonb,
        timeout_milliseconds := 30000
      )
      where exists (
        select 1
        from public.crisal_ai_webhook_config cfg
        where cfg.id = true
          and coalesce(cfg.calls_paused, false) = false
          and nullif(trim(cfg.api_token), '') is not null
          and (
            (cfg.auto_call_enabled = true and cfg.enabled_at is not null)
            or exists (
              select 1
              from public.crisal_ai_call_queue q
              where q.status in ('pending', 'retry')
                and q.next_attempt_at <= now()
            )
          )
      );
    $job$
  );
end
$$;
