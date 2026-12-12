-- Both legacy helpers were superseded by get_site_block_status().
-- Verified: no application references, no cron/trigger use, and no database
-- object dependencies. Keep get_site_block_status() as the active consolidated
-- SECURITY DEFINER check used by visitor-block.functions.ts.
DROP FUNCTION IF EXISTS public.is_customer_blocked(uuid);
DROP FUNCTION IF EXISTS public.is_site_blocked(text, text, uuid);
