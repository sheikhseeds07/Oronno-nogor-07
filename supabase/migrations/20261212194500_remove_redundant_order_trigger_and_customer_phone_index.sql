-- Remove two database objects proven redundant by live catalog and query-plan inspection.
-- No table data, columns, constraints, RLS policies, or application behavior are changed.

-- prepare_incomplete_order_source() already sets originated_from_incomplete
-- from NEW.source on every INSERT/UPDATE, and also preserves the separate
-- created_by / assigned_to behavior. The later BEFORE trigger only repeats
-- the exact same flag assignment and has no other dependents.
DROP TRIGGER IF EXISTS trg_preserve_incomplete_order_origin ON public.orders;
DROP FUNCTION IF EXISTS public.preserve_incomplete_order_origin();

-- The unique constraint index on (phone) already supports the same B-tree
-- lookups. The duplicate non-unique index is used today, so the planner will
-- use the unique index after this redundant copy is removed.
DROP INDEX IF EXISTS public.idx_customer_profiles_phone;
