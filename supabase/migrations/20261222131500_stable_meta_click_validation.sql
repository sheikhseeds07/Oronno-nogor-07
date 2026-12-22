-- Use STABLE because click freshness is evaluated against the current transaction time.
create or replace function public.is_verified_meta_paid_click(p_event jsonb)
returns boolean
language plpgsql
stable
set search_path = pg_catalog
as $fn$
declare
  v_url text := coalesce(p_event->>'event_source_url','');
  v_fbc text := coalesce(p_event->'user_data'->>'fbc','');
  v_fbclid text;
  v_click_ms bigint;
  v_now_ms bigint := (extract(epoch from now()) * 1000)::bigint;
  v_utm_source text;
  v_utm_medium text;
begin
  if v_url = '' then return false; end if;
  v_fbclid := substring(v_url from '[?&]fbclid=([^&#]+)');
  if v_fbclid is not null and v_fbc ~ '^fb\.1\.[0-9]{10,13}\.' then
    v_click_ms := split_part(v_fbc,'.',3)::bigint;
    if right(v_fbc, length(v_fbclid) + 1) = '.' || v_fbclid
       and v_click_ms <= v_now_ms
       and v_click_ms >= v_now_ms - 7 * 24 * 60 * 60 * 1000 then
      return true;
    end if;
  end if;
  v_utm_source := lower(coalesce(substring(v_url from '[?&]utm_source=([^&#]+)'), ''));
  v_utm_medium := lower(coalesce(substring(v_url from '[?&]utm_medium=([^&#]+)'), ''));
  return v_utm_source in ('facebook','facebook_ads','meta','meta_ads','instagram','instagram_ads','fb','ig')
     and v_utm_medium in ('paid','cpc','ppc','paid_social','paidsocial','ads','paid-social');
end;
$fn$;