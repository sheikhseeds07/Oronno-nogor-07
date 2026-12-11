-- Keep the one-minute scheduler alive, but invoke the Edge Function only when work is due.
-- Covers automatic web orders, manually queued calls, retries, stale sends, and confirmed 402 retries.
do $$
declare
  v_job_id bigint;
begin
  select jobid into v_job_id
  from cron.job
  where jobname = 'crisal-ai-order-poll'
  order by jobid
  limit 1;

  if v_job_id is not null then
    perform cron.alter_job(
      v_job_id,
      command := $job$
        select net.http_post(
          url := 'https://frtzlibogmethppqmhtr.supabase.co/functions/v1/crisal-ai-webhook',
          headers := jsonb_build_object(
            'Content-Type', 'application/json',
            'x-crisal-worker-token',
            (select decrypted_secret
             from vault.decrypted_secrets
             where name = 'crisal_ai_worker_token'
             limit 1)
          ),
          body := '{}'::jsonb,
          timeout_milliseconds := 30000
        )
        where exists (
          select 1
          from public.crisal_ai_webhook_config cfg
          where cfg.id = true
            and coalesce(cfg.calls_paused, false) = false
            and nullif(cfg.api_token, '') is not null
            and exists (
              select 1
              from vault.decrypted_secrets s
              where s.name = 'crisal_ai_worker_token'
            )
            and (
              exists (
                select 1
                from public.crisal_ai_call_queue q
                where (
                  q.status in ('pending', 'retry')
                  and q.next_attempt_at <= now()
                ) or (
                  q.status = 'sending'
                  and q.updated_at < now() - interval '15 minutes'
                ) or (
                  q.status = 'failed'
                  and (
                    q.last_error ilike '%HTTP 402%'
                    or q.last_error ilike '%Insufficient Balance%'
                  )
                )
              )
              or (
                cfg.auto_call_enabled is true
                and cfg.enabled_at is not null
                and exists (
                  select 1
                  from public.orders o
                  where o.source = 'web'
                    and o.status = 'web_pending'
                    and o.created_at >= cfg.enabled_at
                    and o.created_at <= now() - make_interval(
                      mins => greatest(0, coalesce(cfg.first_call_delay_minutes, 0))
                    )
                    and not exists (
                      select 1
                      from public.crisal_ai_call_queue q
                      where q.order_id = o.id
                    )
                )
              )
            )
        );
      $job$
    );
  end if;
end
$$;
