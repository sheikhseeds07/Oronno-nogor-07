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


-- Persist the client-classified source on landing checkout intents. The browser
-- source is captured from click IDs/UTMs/referrers and the finalizer copies this
-- durable value onto the resulting order before dispatching Purchase.
drop function if exists public.set_landing_intent_tracking(uuid,text,text,text,text);

create function public.set_landing_intent_tracking(
  p_intent_id uuid,
  p_fbp text,
  p_fbc text,
  p_user_agent text,
  p_source_url text,
  p_marketing_source text default null
)
returns void
language sql
security definer
set search_path = 'pg_catalog'
as $function$
  update public.landing_checkout_intents
     set fbp = coalesce(nullif(left(trim(p_fbp),200),''), fbp),
         fbc = coalesce(nullif(left(trim(p_fbc),500),''), fbc),
         user_agent = coalesce(nullif(left(trim(p_user_agent),500),''), user_agent),
         source_url = coalesce(nullif(left(trim(p_source_url),2000),''), source_url),
         marketing_source = case
           when p_marketing_source in ('facebook_ads','tiktok_ads','organic','direct')
             then p_marketing_source
           else marketing_source
         end
   where id = p_intent_id;
$function$;

revoke all on function public.set_landing_intent_tracking(uuid,text,text,text,text,text) from public, anon, authenticated;
grant execute on function public.set_landing_intent_tracking(uuid,text,text,text,text,text) to service_role;
