-- Remove three orphaned trigger functions left behind by older incomplete-event flows.
-- Verified before removal:
--   * none is attached to any non-internal trigger;
--   * none is referenced by another public function definition;
--   * pg_depend reports no catalog dependents;
--   * repository search found no runtime call sites.
-- Active incomplete-order behavior remains implemented by the current trigger
-- trg_orders_incomplete_source / prepare_incomplete_order_source().
DROP FUNCTION IF EXISTS public.mark_converted_order_as_incomplete_origin();
DROP FUNCTION IF EXISTS public.mark_order_from_incomplete_event();
DROP FUNCTION IF EXISTS public.mark_order_incomplete_from_conversion_event();
