create or replace function public.classify_marketing_source(p_url text)
returns text
language plpgsql
immutable
set search_path = ''
as $fn$
declare
  v_url text := lower(coalesce(p_url, ''));
  v_paid_meta boolean;
  v_paid_tiktok boolean;
begin
  v_paid_meta :=
    v_url ~ '(^|[?&])fbclid=[^&#]+'
    or (
      v_url ~ '(^|[?&])utm_source=(fb|ig|facebook|facebook_ads|meta|meta_ads|instagram|instagram_ads)([&#]|$)'
      and v_url ~ '(^|[?&])utm_medium=(paid|cpc|ppc|paid_social|paidsocial|ads|paid-social)([&#]|$)'
    );
  if v_paid_meta then return 'facebook_ads'; end if;

  v_paid_tiktok :=
    v_url ~ '(^|[?&])ttclid=[^&#]+'
    or (
      v_url ~ '(^|[?&])utm_source=(tiktok|tiktok_ads|tt)([&#]|$)'
      and v_url ~ '(^|[?&])utm_medium=(paid|cpc|ppc|paid_social|paidsocial|ads|paid-social)([&#]|$)'
    );
  if v_paid_tiktok then return 'tiktok_ads'; end if;

  -- Google, social referrals, groups, organic and untagged traffic are Direct.
  return 'direct';
end;
$fn$;