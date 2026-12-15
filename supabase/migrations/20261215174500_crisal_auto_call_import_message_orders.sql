-- Allow imported/message orders into automatic Crisal calls while keeping incomplete orders excluded.
-- Previously skipped imported rows with zero attempts are safely returned to pending once.
create or replace function public.enqueue_crisal_ai_orders(
  p_enabled_at timestamptz,
  p_cutoff timestamptz
) returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  inserted_count integer;
begin
  insert into public.crisal_ai_call_queue(order_id, invoice_no, status, next_attempt_at)
  select o.id, o.invoice_no, 'pending', pg_catalog.now()
  from public.orders o
  where (
      (o.source = 'web' and (
        o.status = 'web_pending'
        or (o.originated_from_import is true and o.status = 'pending')
      ))
      or (o.source = 'manual' and o.status = 'pending')
    )
    and coalesce(o.originated_from_incomplete, false) = false
    and o.created_at >= p_enabled_at
    and o.created_at <= p_cutoff
    and not exists (
      select 1
      from public.crisal_ai_call_queue q
      where q.order_id = o.id
        and not (
          q.status = 'skipped'
          and coalesce(q.attempts, 0) = 0
          and coalesce(q.manual_override, false) = false
        )
    )
  on conflict (order_id) do update
    set status = 'pending',
        next_attempt_at = pg_catalog.now(),
        last_error = null,
        updated_at = pg_catalog.now()
    where public.crisal_ai_call_queue.status = 'skipped'
      and coalesce(public.crisal_ai_call_queue.attempts, 0) = 0
      and coalesce(public.crisal_ai_call_queue.manual_override, false) = false;
  get diagnostics inserted_count = row_count;
  return inserted_count;
end;
$$;

revoke all on function public.enqueue_crisal_ai_orders(timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.enqueue_crisal_ai_orders(timestamptz, timestamptz) to service_role;
