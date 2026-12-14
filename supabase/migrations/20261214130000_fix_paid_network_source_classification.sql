-- Keep source classification aligned between browser and server.
-- Platform referrers are organic unless a paid click ID or paid UTM is present.
create or replace function public.classify_marketing_source(p_url text)
returns text
language plpgsql
immutable
set search_path = ''
as $function$
declare
  v_url text := lower(coalesce(p_url, ''));
  v_paid_meta boolean;
  v_paid_tiktok boolean;
begin
  if v_url = '' then return 'unknown'; end if;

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

  if v_url ~ '(^|[?&])utm_source=(google|bing|yahoo|duckduckgo)([&#]|$)'
     or v_url ~ '(^|//)([a-z0-9-]+\.)*(google|bing|yahoo|duckduckgo)\.'
     or v_url ~ '(^|//)([a-z0-9-]+\.)*(facebook\.com|fb\.com|fb\.me|instagram\.com|tiktok\.com)(/|[?#]|$)'
  then return 'organic'; end if;

  return 'unknown';
end;
$function$;
