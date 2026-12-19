-- UddoktaPay checkout foundation: payment attempts must never be finalized as COD.
-- COD remains the default for every existing and newly-created intent.
ALTER TABLE public.landing_checkout_intents
  ADD COLUMN IF NOT EXISTS payment_method text NOT NULL DEFAULT 'cod',
  ADD COLUMN IF NOT EXISTS payment_status text NOT NULL DEFAULT 'not_required',
  ADD COLUMN IF NOT EXISTS payment_invoice_id text,
  ADD COLUMN IF NOT EXISTS payment_amount numeric(12,2),
  ADD COLUMN IF NOT EXISTS payment_verified_at timestamptz;

ALTER TABLE public.landing_checkout_intents
  DROP CONSTRAINT IF EXISTS landing_checkout_intents_payment_method_check,
  ADD CONSTRAINT landing_checkout_intents_payment_method_check
    CHECK (payment_method IN ('cod', 'uddoktapay')),
  DROP CONSTRAINT IF EXISTS landing_checkout_intents_payment_status_check,
  ADD CONSTRAINT landing_checkout_intents_payment_status_check
    CHECK (payment_status IN ('not_required', 'pending', 'paid', 'failed', 'cancelled'));

CREATE UNIQUE INDEX IF NOT EXISTS landing_checkout_intents_payment_invoice_uidx
  ON public.landing_checkout_intents (payment_invoice_id)
  WHERE payment_invoice_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.guard_landing_checkout_payment_before_finalize()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.final_order_id IS NOT NULL
     AND NEW.payment_method = 'uddoktapay'
     AND (NEW.payment_status <> 'paid' OR NEW.payment_verified_at IS NULL) THEN
    RAISE EXCEPTION 'অনলাইন পেমেন্ট সফলভাবে যাচাই না হওয়া পর্যন্ত অর্ডার তৈরি করা যাবে না';
  END IF;

  IF NEW.payment_method = 'uddoktapay' AND NEW.payment_status IN ('pending', 'failed', 'cancelled') THEN
    NEW.state := CASE WHEN NEW.payment_status = 'pending' THEN 'payment_pending' ELSE 'cancelled' END;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_landing_checkout_payment_before_finalize
  ON public.landing_checkout_intents;
CREATE TRIGGER trg_guard_landing_checkout_payment_before_finalize
BEFORE UPDATE OF final_order_id, payment_method, payment_status, payment_verified_at
ON public.landing_checkout_intents
FOR EACH ROW
EXECUTE FUNCTION public.guard_landing_checkout_payment_before_finalize();

COMMENT ON COLUMN public.landing_checkout_intents.payment_method IS
  'cod by default; uddoktapay requires a server-verified paid status before finalization';
COMMENT ON COLUMN public.landing_checkout_intents.payment_status IS
  'Server-managed payment state; never trust browser-provided values';
