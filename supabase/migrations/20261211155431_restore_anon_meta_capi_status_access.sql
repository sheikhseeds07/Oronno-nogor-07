-- Temporary diagnostic rollback; the following migration restores the intentional anon restriction.
GRANT EXECUTE ON FUNCTION public.get_meta_capi_status() TO anon;
