-- Preserve the Nov 27 security hardening: public visitors must not execute this SECURITY DEFINER RPC.
REVOKE EXECUTE ON FUNCTION public.get_meta_capi_status() FROM anon;
