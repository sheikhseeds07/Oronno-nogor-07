import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { z } from "zod";
import { supabase } from "@/lib/personal-supabase/client";
import { LANDING_PAGES_COLUMNS, LANDING_PRODUCT_COLUMNS } from "@/lib/read-columns";

type EdgeCache = {
  match(request: Request): Promise<Response | undefined>;
  put(request: Request, response: Response): Promise<void>;
};

const LANDING_CACHE_TTL_MS = 5 * 60_000;
// Worker-isolate cache avoids repeated Supabase reads when the Cache API is
// unavailable and collapses concurrent cold requests for the same slug.
const localLandingCache = new Map<string, { expiresAt: number; page: unknown }>();
const landingLoadsInFlight = new Map<string, Promise<unknown>>();

function edgeCacheKey(slug: string): Request | null {
  try {
    const request = getRequest();
    if (!request?.url) return null;
    // A fixed synthetic host makes the Cache API key identical on both public domains.
    // Cache API remains PoP-local; the host only removes needless hostname duplication.
    const url = new URL(`https://oronno-shared-edge-cache.internal/__oronno_edge_cache/landing-pages/${encodeURIComponent(slug)}?v=landing-v5`);
    return new Request(url.toString(), { method: "GET" });
  } catch {
    return null;
  }
}

async function readEdgeCache(slug: string): Promise<{ hit: boolean; page?: unknown }> {
  const cache = (globalThis as typeof globalThis & { caches?: { default?: EdgeCache } }).caches?.default;
  const key = edgeCacheKey(slug);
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

async function writeEdgeCache(slug: string, page: unknown): Promise<void> {
  const cache = (globalThis as typeof globalThis & { caches?: { default?: EdgeCache } }).caches?.default;
  const key = edgeCacheKey(slug);
  if (!cache || !key) return;
  try {
    await cache.put(key, new Response(JSON.stringify({ page }), {
      headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=300" },
    }));
  } catch {
    // Cache failures must never affect landing-page rendering.
  }
}

function rememberLandingPage(slug: string, page: unknown) {
  const now = Date.now();
  for (const [key, entry] of localLandingCache) {
    if (entry.expiresAt <= now) localLandingCache.delete(key);
  }
  while (localLandingCache.size >= 200 && !localLandingCache.has(slug)) {
    const oldest = localLandingCache.keys().next().value as string | undefined;
    if (!oldest) break;
    localLandingCache.delete(oldest);
  }
  localLandingCache.set(slug, { expiresAt: now + LANDING_CACHE_TTL_MS, page });
}

/** Fetch a published landing page through shared Cloudflare and isolate caches. */
export const getLandingPageForRoute = createServerFn({ method: "GET" })
  .inputValidator((input) => z.object({ slug: z.string().min(1).max(160) }).parse(input))
  .handler(async ({ data }) => {
    const local = localLandingCache.get(data.slug);
    if (local && local.expiresAt > Date.now()) return local.page;
    if (local) localLandingCache.delete(data.slug);

    const pending = landingLoadsInFlight.get(data.slug);
    if (pending) return pending;

    const load = (async () => {
      const cached = await readEdgeCache(data.slug);
      if (cached.hit) {
        const page = cached.page ?? null;
        rememberLandingPage(data.slug, page);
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
      rememberLandingPage(data.slug, value);
      await writeEdgeCache(data.slug, value);
      return value;
    })();

    landingLoadsInFlight.set(data.slug, load);
    try {
      return await load;
    } finally {
      if (landingLoadsInFlight.get(data.slug) === load) landingLoadsInFlight.delete(data.slug);
    }
  });
