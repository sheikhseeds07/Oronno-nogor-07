CREATE TABLE IF NOT EXISTS public.employee_order_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  requester_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  recipient_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  requested_count integer NOT NULL CHECK (requested_count BETWEEN 1 AND 200),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','rejected')),
  order_ids uuid[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  responded_at timestamptz,
  CONSTRAINT employee_order_requests_distinct_users CHECK (requester_id <> recipient_id)
);
CREATE INDEX IF NOT EXISTS employee_order_requests_requester_created_idx
  ON public.employee_order_requests (requester_id, created_at DESC);
CREATE INDEX IF NOT EXISTS employee_order_requests_recipient_status_created_idx
  ON public.employee_order_requests (recipient_id, status, created_at DESC);
ALTER TABLE public.employee_order_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.employee_order_requests FROM anon, authenticated;
GRANT ALL ON public.employee_order_requests TO service_role;

CREATE OR REPLACE FUNCTION public.accept_employee_order_request(p_request_id uuid, p_recipient_id uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_request public.employee_order_requests%ROWTYPE;
  v_order_ids uuid[];
  v_count integer;
BEGIN
  SELECT * INTO v_request
  FROM public.employee_order_requests
  WHERE id = p_request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'রিকোয়েস্ট পাওয়া যায়নি';
  END IF;
  IF v_request.recipient_id <> p_recipient_id THEN
    RAISE EXCEPTION 'এই রিকোয়েস্ট গ্রহণ করার অনুমতি নেই';
  END IF;
  IF v_request.status <> 'pending' THEN
    RAISE EXCEPTION 'এই রিকোয়েস্টের উত্তর আগেই দেওয়া হয়েছে';
  END IF;

  SELECT array_agg(picked.id ORDER BY picked.created_at, picked.id)
  INTO v_order_ids
  FROM (
    SELECT o.id, o.created_at
    FROM public.orders o
    WHERE o.assigned_to = p_recipient_id
      AND o.status::text = 'web_pending'
    ORDER BY o.created_at ASC, o.id ASC
    LIMIT v_request.requested_count
    FOR UPDATE SKIP LOCKED
  ) AS picked;

  v_count := COALESCE(array_length(v_order_ids, 1), 0);
  IF v_count <> v_request.requested_count THEN
    RAISE EXCEPTION 'আপনার কাছে পর্যাপ্ত Web Pending অর্ডার নেই। বর্তমানে %টি অর্ডার স্থানান্তরযোগ্য।', v_count;
  END IF;

  UPDATE public.orders
  SET assigned_to = v_request.requester_id
  WHERE id = ANY(v_order_ids)
    AND assigned_to = p_recipient_id
    AND status::text = 'web_pending';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'অর্ডার স্থানান্তর করা যায়নি';
  END IF;

  UPDATE public.employee_order_requests
  SET status = 'accepted', order_ids = v_order_ids, responded_at = now()
  WHERE id = p_request_id;

  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.accept_employee_order_request(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.accept_employee_order_request(uuid, uuid) TO service_role;
