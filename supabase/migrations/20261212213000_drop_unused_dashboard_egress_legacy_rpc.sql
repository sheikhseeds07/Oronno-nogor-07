-- The dashboard now uses dashboard_egress_summary.
-- This legacy SECURITY DEFINER RPC had no application callers and was restricted
-- to service_role; remove the obsolete duplicate implementation.
DROP FUNCTION IF EXISTS public.dashboard_egress_summary_legacy(timestamptz, timestamptz);
