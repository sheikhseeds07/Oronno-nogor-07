-- Include valid message/manual orders in automatic Crisal confirmation calls.
-- Incomplete and imported orders are deliberately excluded.
create or replace function public.enqueue_crisal_ai_orders(
  p_enabled_at timestamptz,
  p_cutoff timestamptz
) returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  inserted_count integer;
begin
  insert into public.crisal_ai_call_queue(order_id, invoice_no, status, next_attempt_at)
  select o.id, o.invoice_no, 'pending', now()
  from public.orders o
  where (
      (o.source = 'web' and o.status = 'web_pending')
      or (o.source = 'manual' and o.status = 'pending')
    )
    and coalesce(o.originated_from_import, false) = false
    and coalesce(o.originated_from_incomplete, false) = false
    and o.created_at >= p_enabled_at
    and o.created_at <= p_cutoff
    and not exists (
      select 1 from public.crisal_ai_call_queue q where q.order_id = o.id
    )
  on conflict (order_id) do nothing;
  get diagnostics inserted_count = row_count;
  return inserted_count;
end;
$$;

revoke all on function public.enqueue_crisal_ai_orders(timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.enqueue_crisal_ai_orders(timestamptz, timestamptz) to service_role;
