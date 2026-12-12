import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { supabaseAdmin } from "@/lib/personal-supabase/client.server";

const HeartbeatInput = z.object({
  id: z.string().uuid(),
  path: z.string().min(1).max(300),
});

type LandingIds = { landingPageId: string | null; productId: string | null };
type LandingCache = { expiresAt: number; value: LandingIds };
type EdgeCache = {
  match(request: Request): Promise<Response | undefined>;
  put(request: Request, response: Response): Promise<void>;
};
const LANDING_LOOKUP_TTL_MS = 60 * 60_000;
const landingLookupCache = new Map<string, LandingCache>();
const landingLookupInFlight = new Map<string, Promise<LandingIds>>();

function edgeCacheKey(request: Request, slug: string): Request {
  const url = new URL(`/__oronno_edge_cache/visitor-landing-ids/${encodeURIComponent(slug)}?v=1`, request.url);
  return new Request(url.toString(), { method: "GET" });
}

async function readEdgeLandingIds(request: Request, slug: string): Promise<LandingIds | null> {
  const cache = (globalThis as typeof globalThis & { caches?: { default?: EdgeCache } }).caches?.default;
  if (!cache) return null;
  try {
    const response = await cache.match(edgeCacheKey(request, slug));
    if (!response) return null;
    const value = await response.json() as LandingIds;
    if (!value || (value.landingPageId !== null && typeof value.landingPageId !== "string") ||
      (value.productId !== null && typeof value.productId !== "string")) return null;
    return value;
  } catch {
    return null;
  }
}

async function writeEdgeLandingIds(request: Request, slug: string, value: LandingIds, ttlMs: number): Promise<void> {
  const cache = (globalThis as typeof globalThis & { caches?: { default?: EdgeCache } }).caches?.default;
  if (!cache) return;
  try {
    await cache.put(edgeCacheKey(request, slug), new Response(JSON.stringify(value), {
      headers: { "Content-Type": "application/json", "Cache-Control": `public, max-age=${Math.max(1, Math.floor(ttlMs / 1000))}` },
    }));
  } catch {
    // Edge cache is an optimization only; heartbeat must remain best-effort.
  }
}

async function getLandingIds(request: Request, slug: string): Promise<LandingIds> {
  const now = Date.now();
  const cached = landingLookupCache.get(slug);
  if (cached && cached.expiresAt > now) return cached.value;
  if (cached) landingLookupCache.delete(slug);

  const pending = landingLookupInFlight.get(slug);
  if (pending) return pending;

  const load = (async () => {
    const edgeValue = await readEdgeLandingIds(request, slug);
    if (edgeValue) {
      landingLookupCache.set(slug, { expiresAt: Date.now() + LANDING_LOOKUP_TTL_MS, value: edgeValue });
      return edgeValue;
    }

    const { data, error } = await supabaseAdmin
      .from("landing_pages")
      .select("id,product_id")
      .eq("slug", slug)
      .maybeSingle();

    const value: LandingIds = {
      landingPageId: error ? null : data?.id ?? null,
      productId: error ? null : data?.product_id ?? null,
    };
    const ttlMs = error ? 30_000 : data ? LANDING_LOOKUP_TTL_MS : 60_000;
    if (landingLookupCache.size >= 500) {
      for (const [key, entry] of landingLookupCache) {
        if (entry.expiresAt <= now) landingLookupCache.delete(key);
      }
      while (landingLookupCache.size >= 500) {
        const oldest = landingLookupCache.keys().next().value as string | undefined;
        if (!oldest) break;
        landingLookupCache.delete(oldest);
      }
    }
    landingLookupCache.set(slug, { expiresAt: Date.now() + ttlMs, value });
    if (!error) await writeEdgeLandingIds(request, slug, value, ttlMs);
    return value;
  })();

  landingLookupInFlight.set(slug, load);
  try {
    return await load;
  } finally {
    if (landingLookupInFlight.get(slug) === load) landingLookupInFlight.delete(slug);
  }
}

export const Route = createFileRoute("/api/visitor/heartbeat")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const input = HeartbeatInput.safeParse(await request.json().catch(() => null));
        if (!input.success) return new Response(null, { status: 400 });

        const { id, path } = input.data;
        if (path !== "/" && !path.startsWith("/landing/")) {
          return new Response(null, { status: 400 });
        }

        const segments = path.split("/").filter(Boolean);
        const slug = segments[0] === "landing" ? segments[1] ?? null : null;
        const ids = slug ? await getLandingIds(request, slug) : { landingPageId: null, productId: null };

        // Analytics-only: preserve the existing best-effort behavior and never
        // block page rendering if the heartbeat RPC is temporarily unavailable.
        try {
          await (supabaseAdmin as any).rpc("heartbeat_site_visitor", {
            p_id: id,
            p_path: path,
            p_landing_page_id: ids.landingPageId,
            p_product_id: ids.productId,
          });
        } catch {
          // Deliberately silent, matching the previous browser-side tracker.
        }
        return new Response(null, { status: 204 });
      },
    },
  },
});
