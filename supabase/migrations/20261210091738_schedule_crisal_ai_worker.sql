do $$
declare
  worker_secret text;
begin
  worker_secret := encode(gen_random_bytes(32), 'hex');
  update public.crisal_ai_webhook_config
    set worker_token = worker_secret
    where id = true;
  perform vault.create_secret(
    worker_secret,
    'crisal_ai_worker_token',
    'Private authentication token for the scheduled Crisal AI queue worker',
    null
  );
  if exists (select 1 from cron.job where jobname = 'crisal-ai-order-poll') then
    perform cron.unschedule((select jobid from cron.job where jobname = 'crisal-ai-order-poll' limit 1));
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
      );
    $job$
  );
end $$;
