-- The trend RPC is called from an authenticated TanStack server function using
-- the request-scoped Supabase client. Keep SECURITY INVOKER so existing table
-- grants and RLS policies continue to enforce each user's order visibility.
grant execute on function public.dashboard_business_performance_trend(timestamptz, timestamptz) to authenticated;
