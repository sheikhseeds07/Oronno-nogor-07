import { supabase } from "@/lib/personal-supabase/client";
import { readPublicSettingsCacheEntry, writePublicSettingsCache } from "@/lib/public-settings-cache";
import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { getCloudflareR2Bucket } from "@/lib/cloudflare-r2.server";

export type PublicSiteSettings = Record<string, unknown> & {
  site_name?: string;
  tagline?: string;
  header_subtitle?: string;
  logo_url?: string;
  phone?: string;
  email?: string;
  address?: string;
  youtube?: string;
  tiktok?: string;
  contact_phone?: string;
  contact_page_message_url?: string;
  delivery_charge_inside?: number;
  delivery_charge_outside?: number;
  free_delivery_above?: number;
  delivery_zones?: Array<{ id: string; label: string; fee: number }>;
  delivery_rules?: Array<{ id: string; min_order: number; fee: number }>;
  minimum_home_order?: number;
  minimum_home_order_enabled?: boolean;
};

export type PublicSiteSettingsRow = { settings: PublicSiteSettings } | null;

const SETTINGS_CACHE_TTL_MS = 5 * 60_000;
type EdgeCache = {
  match(request: Request): Promise<Response | undefined>;
  put(request: Request, response: Response): Promise<void>;
};
const localSettingsCache = new Map<string, { expiresAt: number; value: PublicSiteSettingsRow }>();
const settingsLoadsInFlight = new Map<string, Promise<PublicSiteSettingsRow>>();
type SettingsR2 = { head(key: string): Promise<{ etag: string } | null>; get(key: string): Promise<{ text(): Promise<string> } | null>; put(key: string, value: string, options?: { httpMetadata?: { contentType?: string; cacheControl?: string } }): Promise<unknown> };
const SETTINGS_R2_KEY = "__public_cache/site_settings.json";
const SETTINGS_EDGE_TTL_SECONDS = 31_536_000;
function settingsVersionedEdgeKey(etag: string): Request { const url = new URL("https://oronno-shared-edge-cache.internal/__oronno_edge_cache/public-site-settings"); url.searchParams.set("v", etag); return new Request(url.toString(), { method: "GET" }); }
async function readVersionedSettingsSnapshot(): Promise<{ found: boolean; value?: PublicSiteSettingsRow }> {
  const bucket = getCloudflareR2Bucket<SettingsR2>(); if (!bucket) return { found: false };
  try { const meta = await bucket.head(SETTINGS_R2_KEY); if (!meta?.etag) return { found: false };
    const localKey = "public-settings-r2:" + meta.etag; const local = localSettingsCache.get(localKey);
    if (local && local.expiresAt > Date.now()) return { found: true, value: local.value };
    const cache = (globalThis as typeof globalThis & { caches?: { default?: EdgeCache } }).caches?.default; const cacheKey = settingsVersionedEdgeKey(meta.etag);
    if (cache) { const hit = await cache.match(cacheKey).catch(() => undefined); if (hit) { const value = await hit.json() as PublicSiteSettingsRow; localSettingsCache.set(localKey, { expiresAt: Date.now() + SETTINGS_CACHE_TTL_MS, value }); return { found: true, value }; } }
    const object = await bucket.get(SETTINGS_R2_KEY); if (!object) return { found: false };
    const value = await object.text().then((raw) => JSON.parse(raw) as PublicSiteSettingsRow);
    if (cache) await cache.put(cacheKey, new Response(JSON.stringify(value), { headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=" + SETTINGS_EDGE_TTL_SECONDS + ", immutable" } })).catch(() => undefined);
    localSettingsCache.set(localKey, { expiresAt: Date.now() + SETTINGS_CACHE_TTL_MS, value }); return { found: true, value };
  } catch { return { found: false }; }
}
async function writeSettingsR2Snapshot(value: PublicSiteSettingsRow): Promise<void> { const bucket = getCloudflareR2Bucket<SettingsR2>(); if (!bucket) return; await bucket.put(SETTINGS_R2_KEY, JSON.stringify(value), { httpMetadata: { contentType: "application/json", cacheControl: "no-store" } }).catch(() => undefined); }

function settingsEdgeCacheKey(): Request | null {
  try {
    const request = getRequest();
    if (!request?.url) return null;
    // Share the same Cache API key across sheikhseeds.com and oronnonogor.com.
    return new Request("https://oronno-shared-edge-cache.internal/__oronno_edge_cache/public-site-settings?v=2", { method: "GET" });
  } catch {
    return null;
  }
}

async function readSettingsEdgeCache(): Promise<{ hit: boolean; value?: PublicSiteSettingsRow }> {
  const cache = (globalThis as typeof globalThis & { caches?: { default?: EdgeCache } }).caches?.default;
  const key = settingsEdgeCacheKey();
  if (!cache || !key) return { hit: false };
  try {
    const response = await cache.match(key);
    if (!response) return { hit: false };
    return { hit: true, value: await response.json() as PublicSiteSettingsRow };
  } catch {
    return { hit: false };
  }
}

async function writeSettingsEdgeCache(value: PublicSiteSettingsRow): Promise<void> {
  const cache = (globalThis as typeof globalThis & { caches?: { default?: EdgeCache } }).caches?.default;
  const key = settingsEdgeCacheKey();
  if (!cache || !key) return;
  try {
    await cache.put(key, new Response(JSON.stringify(value), {
      headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=300" },
    }));
  } catch {
    // Cache failures must never affect storefront settings.
  }
}

function mergePublicSettings(rows: Array<{ settings?: PublicSiteSettings | null }> | null | undefined): PublicSiteSettingsRow {
  const list = Array.isArray(rows) ? rows : [];
  const settings = list.reduce((merged, row) => ({ ...merged, ...((row?.settings as PublicSiteSettings | null) ?? {}) }), {} as PublicSiteSettings);
  const popupKeys = ["home_nutrimix_popup_enabled", "home_nutrimix_product_name", "home_nutrimix_product_price", "home_nutrimix_product_old_price", "home_nutrimix_product_image", "home_nutrimix_popup_heading", "home_nutrimix_popup_description", "home_nutrimix_accept_text", "home_nutrimix_decline_text"] as const;
  for (const row of list) {
    const rowSettings = (row?.settings as PublicSiteSettings | null) ?? {};
    for (const key of popupKeys) if (key in rowSettings) (settings as Record<string, unknown>)[key] = rowSettings[key];
  }
  const minimumSettings = (list[0]?.settings as PublicSiteSettings | null) ?? {};
  for (const key of ["minimum_home_order", "minimum_home_order_enabled"] as const) {
    if (Object.prototype.hasOwnProperty.call(minimumSettings, key)) (settings as Record<string, unknown>)[key] = minimumSettings[key];
  }
  return { settings };
}

/**
 * Public settings are shared at the Cloudflare edge for five minutes, then
 * reused in the Worker isolate. This keeps anonymous page views from each
 * issuing their own identical PostgREST read. Admin saves still update the
 * browser/React Query cache immediately; other visitors see changes within
 * the existing five-minute freshness window.
 */
export const getPublicSiteSettings = createServerFn({ method: "GET" }).handler(async (): Promise<PublicSiteSettingsRow> => {
  const versioned = await readVersionedSettingsSnapshot();
  if (versioned.found) return versioned.value ?? null;
  const key = "public-settings-v1";
  const now = Date.now();
  const local = localSettingsCache.get(key);
  if (local && local.expiresAt > now) return local.value;
  if (local) localSettingsCache.delete(key);

  const pending = settingsLoadsInFlight.get(key);
  if (pending) return pending;

  const load = (async () => {
    const edge = await readSettingsEdgeCache();
    if (edge.hit) {
      const value = edge.value ?? null;
      localSettingsCache.set(key, { expiresAt: Date.now() + SETTINGS_CACHE_TTL_MS, value });
      return value;
    }

    const { data, error } = await supabase.from("site_settings").select("settings").order("id", { ascending: true }).limit(10);
    if (error) throw error;
    const value = mergePublicSettings(data);
    localSettingsCache.set(key, { expiresAt: Date.now() + SETTINGS_CACHE_TTL_MS, value });
    await Promise.all([writeSettingsEdgeCache(value), writeSettingsR2Snapshot(value)]);
    return value;
  })();

  settingsLoadsInFlight.set(key, load);
  try {
    return await load;
  } finally {
    if (settingsLoadsInFlight.get(key) === load) settingsLoadsInFlight.delete(key);
  }
});

/**
 * Browser cache timestamps are preserved so expired values never become
 * artificially fresh during hydration. Admin saves write through to both
 * the browser cache and React Query cache.
 */
export const publicSiteSettingsQuery = {
  queryKey: ["site-settings-public"] as const,
  initialData: (): PublicSiteSettingsRow | undefined => {
    const cached = readPublicSettingsCacheEntry<PublicSiteSettings>();
    return cached ? { settings: cached.value } : undefined;
  },
  initialDataUpdatedAt: (): number | undefined =>
    readPublicSettingsCacheEntry<PublicSiteSettings>()?.savedAt,
  queryFn: async (): Promise<PublicSiteSettingsRow> => {
    const value = await getPublicSiteSettings();
    if (value?.settings) writePublicSettingsCache(value.settings);
    return value;
  },
  staleTime: SETTINGS_CACHE_TTL_MS,
  refetchOnMount: true,
  gcTime: 12 * 60 * 60_000,
  refetchOnWindowFocus: false,
  refetchOnReconnect: false,
};
