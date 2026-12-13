import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { z } from "zod";
import { supabase } from "@/lib/personal-supabase/client";
import { getCloudflareR2Bucket } from "@/lib/cloudflare-r2.server";
import { LANDING_PAGES_COLUMNS, LANDING_PRODUCT_COLUMNS } from "@/lib/read-columns";

type EdgeCache = {
  match(request: Request): Promise<Response | undefined>;
  put(request: Request, response: Response): Promise<void>;
};
type R2ObjectLike = { etag: string; text(): Promise<string> };
type R2BucketLike = {
  head(key: string): Promise<{ etag: string } | null>;
  get(key: string): Promise<R2ObjectLike | null>;
  put(key: string, value: string, options?: { httpMetadata?: { contentType?: string; cacheControl?: string } }): Promise<unknown>;
};

const LANDING_CACHE_TTL_MS = 5 * 60_000;
const VERSIONED_EDGE_CACHE_TTL_SECONDS = 31_536_000;
const localLandingCache = new Map<string, { expiresAt: number; page: unknown }>();
const landingLoadsInFlight = new Map<string, Promise<unknown>>();

function getR2Bucket(): R2BucketLike | undefined {
  return getCloudflareR2Bucket<R2BucketLike>();
}
function snapshotKey(slug: string): string {
  return `__public_cache/landing_pages/${encodeURIComponent(slug)}.json`;
}
function edgeCacheKey(slug: string, version: string): Request {
  const url = new URL(`https://oronno-shared-edge-cache.internal/__oronno_edge_cache/landing-pages/${encodeURIComponent(slug)}`);
  url.searchParams.set("v", version);
  return new Request(url.toString(), { method: "GET" });
}
function fallbackEdgeCacheKey(slug: string): Request | null {
  try {
    const request = getRequest();
    if (!request?.url) return null;
    const url = new URL(`https://oronno-shared-edge-cache.internal/__oronno_edge_cache/landing-pages/${encodeURIComponent(slug)}`);
    url.searchParams.set("v", "landing-fallback-v1");
    return new Request(url.toString(), { method: "GET" });
  } catch {
    return null;
  }
}
function edgeCache(): EdgeCache | undefined {
  return (globalThis as typeof globalThis & { caches?: { default?: EdgeCache } }).caches?.default;
}

function rememberVersionedLandingPage(key: string, page: unknown) {
  const now = Date.now();
  for (const [cachedKey, entry] of localLandingCache) {
    if (entry.expiresAt <= now) localLandingCache.delete(cachedKey);
  }
  while (localLandingCache.size >= 200 && !localLandingCache.has(key)) {
    const oldest = localLandingCache.keys().next().value as string | undefined;
    if (!oldest) break;
    localLandingCache.delete(oldest);
  }
  localLandingCache.set(key, { expiresAt: now + LANDING_CACHE_TTL_MS, page });
}

async function readVersionedR2Snapshot(slug: string): Promise<{ found: boolean; page?: unknown; version?: string }> {
  const bucket = getR2Bucket();
  if (!bucket) return { found: false };
  const key = snapshotKey(slug);
  try {
    // R2 HEAD is strongly consistent globally. Its ETag changes as soon as an
    // admin publishes a new snapshot, so every PoP moves to the new cache key.
    const metadata = await bucket.head(key);
    if (!metadata?.etag) return { found: false };
    const version = metadata.etag;
    const localKey = `${slug}:${version}`;
    const local = localLandingCache.get(localKey);
    if (local && local.expiresAt > Date.now()) return { found: true, page: local.page, version };
    if (local) localLandingCache.delete(localKey);

    const cache = edgeCache();
    const cacheKey = edgeCacheKey(slug, version);
    if (cache) {
      const hit = await cache.match(cacheKey).catch(() => undefined);
      if (hit) {
        const payload = await hit.json() as { page?: unknown };
        const page = payload?.page ?? null;
        rememberVersionedLandingPage(localKey, page);
        return { found: true, page, version };
      }
    }

    const object = await bucket.get(key);
    if (!object) return { found: false };
    const payload = JSON.parse(await object.text()) as { page?: unknown };
    const page = payload?.page ?? null;
    if (cache) {
      await cache.put(cacheKey, new Response(JSON.stringify({ page }), {
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": `public, max-age=${VERSIONED_EDGE_CACHE_TTL_SECONDS}, immutable`,
        },
      })).catch(() => undefined);
    }
    rememberVersionedLandingPage(localKey, page);
    return { found: true, page, version };
  } catch {
    // R2/cache failure falls back to the existing bounded Supabase path.
    return { found: false };
  }
}

async function readFallbackEdgeCache(slug: string): Promise<{ hit: boolean; page?: unknown }> {
  const cache = edgeCache();
  const key = fallbackEdgeCacheKey(slug);
  if (!cache || !key) return { hit: false };
  try {
    const response = await cache.match(key);
    if (!response) return { hit: false };
    const payload = await response.json() as { page?: unknown };
    return { hit: true, page: payload?.page ?? null };
  } catch {
    return { hit: false };
  }
}
async function writeFallbackEdgeCache(slug: string, page: unknown): Promise<void> {
  const cache = edgeCache();
  const key = fallbackEdgeCacheKey(slug);
  if (!cache || !key) return;
  try {
    await cache.put(key, new Response(JSON.stringify({ page }), {
      headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=300" },
    }));
  } catch {
    // Cache failures must never affect landing-page rendering.
  }
}
function rememberFallbackLandingPage(slug: string, page: unknown) {
  const now = Date.now();
  for (const [key, entry] of localLandingCache) {
    if (entry.expiresAt <= now) localLandingCache.delete(key);
  }
  const key = `${slug}:fallback`;
  while (localLandingCache.size >= 200 && !localLandingCache.has(key)) {
    const oldest = localLandingCache.keys().next().value as string | undefined;
    if (!oldest) break;
    localLandingCache.delete(oldest);
  }
  localLandingCache.set(key, { expiresAt: now + LANDING_CACHE_TTL_MS, page });
}

/** R2 snapshot first; Supabase is only the bootstrap fallback until a page is saved in admin. */
export const getLandingPageForRoute = createServerFn({ method: "GET" })
  .inputValidator((input) => z.object({ slug: z.string().min(1).max(160) }).parse(input))
  .handler(async ({ data }) => {
    const snapshot = await readVersionedR2Snapshot(data.slug);
    if (snapshot.found) return snapshot.page ?? null;

    const fallbackKey = `${data.slug}:fallback`;
    const local = localLandingCache.get(fallbackKey);
    if (local && local.expiresAt > Date.now()) return local.page;
    if (local) localLandingCache.delete(fallbackKey);

    const pending = landingLoadsInFlight.get(data.slug);
    if (pending) return pending;

    const load = (async () => {
      const cached = await readFallbackEdgeCache(data.slug);
      if (cached.hit) {
        const page = cached.page ?? null;
        rememberFallbackLandingPage(data.slug, page);
        return page;
      }
      const { data: page, error } = await supabase
        .from("landing_pages")
        .select(`${LANDING_PAGES_COLUMNS}, products(${LANDING_PRODUCT_COLUMNS})`)
        .eq("slug", data.slug)
        .eq("is_published", true)
        .maybeSingle();
      if (error) throw error;
      const value = page ?? null;
      rememberFallbackLandingPage(data.slug, value);
      await writeFallbackEdgeCache(data.slug, value);
      if (page) {
        const bucket = getR2Bucket();
        if (bucket) {
          await bucket.put(snapshotKey(data.slug), JSON.stringify({ page }), {
            httpMetadata: { contentType: "application/json", cacheControl: "no-store" },
          }).catch(() => undefined);
        }
      }
      return value;
    })();

    landingLoadsInFlight.set(data.slug, load);
    try {
      return await load;
    } finally {
      if (landingLoadsInFlight.get(data.slug) === load) landingLoadsInFlight.delete(data.slug);
    }
  });
