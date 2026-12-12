-- Supports the Order List's global invoice ordering without a full-table sort.
-- The index is non-destructive and keeps the existing NULLS LAST ordering.
CREATE INDEX IF NOT EXISTS idx_orders_invoice_created_desc
  ON public.orders (invoice_no DESC NULLS LAST, created_at DESC)
  INCLUDE (status);
