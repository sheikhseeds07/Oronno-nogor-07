import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { supabaseAdmin } from "@/lib/personal-supabase/client.server";
import { getCloudflareR2Bucket } from "@/lib/cloudflare-r2.server";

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
type R2LandingObject = { text(): Promise<string> };
type R2LandingBucket = {
  head(key: string): Promise<{ etag: string } | null>;
  get(key: string): Promise<R2LandingObject | null>;
};
const LANDING_LOOKUP_TTL_MS = 60 * 60_000;
const landingLookupCache = new Map<string, LandingCache>();
const landingLookupInFlight = new Map<string, Promise<LandingIds>>();

function edgeCacheKey(request: Request, slug: string, version: string): Request {
  const url = new URL(`/__oronno_edge_cache/visitor-landing-ids/${encodeURIComponent(slug)}?v=${encodeURIComponent(version)}`, request.url);
  return new Request(url.toString(), { method: "GET" });
}

function r2LandingSnapshotKey(slug: string): string {
  return `__public_cache/landing_pages/${encodeURIComponent(slug)}.json`;
}

function parseLandingIds(payload: unknown): LandingIds | null {
  if (!payload || typeof payload !== "object") return null;
  const page = (payload as { page?: unknown }).page;
  if (!page || typeof page !== "object") return null;
  const row = page as { id?: unknown; product_id?: unknown };
  if (typeof row.id !== "string") return null;
  if (row.product_id !== null && typeof row.product_id !== "string" && typeof row.product_id !== "undefined") return null;
  return { landingPageId: row.id, productId: typeof row.product_id === "string" ? row.product_id : null };
}

async function readEdgeLandingIds(request: Request, slug: string, version: string): Promise<LandingIds | null> {
  const cache = (globalThis as typeof globalThis & { caches?: { default?: EdgeCache } }).caches?.default;
  if (!cache) return null;
  try {
    const response = await cache.match(edgeCacheKey(request, slug, version));
    if (!response) return null;
    const value = await response.json() as LandingIds;
    if (!value || (value.landingPageId !== null && typeof value.landingPageId !== "string") ||
      (value.productId !== null && typeof value.productId !== "string")) return null;
    return value;
  } catch {
    return null;
  }
}

async function writeEdgeLandingIds(request: Request, slug: string, version: string, value: LandingIds, ttlMs: number): Promise<void> {
  const cache = (globalThis as typeof globalThis & { caches?: { default?: EdgeCache } }).caches?.default;
  if (!cache) return;
  try {
    await cache.put(edgeCacheKey(request, slug, version), new Response(JSON.stringify(value), {
      headers: { "Content-Type": "application/json", "Cache-Control": `public, max-age=${Math.max(1, Math.floor(ttlMs / 1000))}` },
    }));
  } catch {
    // Edge cache is an optimization only; heartbeat must remain best-effort.
  }
}

async function getLandingIds(request: Request, slug: string): Promise<LandingIds> {
  // Published landing pages already have a versioned R2 snapshot containing
  // their canonical id/product_id. Read that before PostgREST so heartbeat
  // attribution does not repeatedly query landing_pages in Supabase.
  const r2 = getCloudflareR2Bucket<R2LandingBucket>();
  if (r2) {
    try {
      const key = r2LandingSnapshotKey(slug);
      const metadata = await r2.head(key);
      const version = metadata?.etag;
      if (version) {
        const versionedLocalKey = `${slug}:${version}`;
        const now = Date.now();
        const local = landingLookupCache.get(versionedLocalKey);
        if (local && local.expiresAt > now) return local.value;
        if (local) landingLookupCache.delete(versionedLocalKey);

        const edgeValue = await readEdgeLandingIds(request, slug, version);
        if (edgeValue) {
          landingLookupCache.set(versionedLocalKey, { expiresAt: Date.now() + LANDING_LOOKUP_TTL_MS, value: edgeValue });
          return edgeValue;
        }

        const object = await r2.get(key);
        if (object) {
          const payload = JSON.parse(await object.text()) as unknown;
          const value = parseLandingIds(payload);
          if (value) {
            landingLookupCache.set(versionedLocalKey, { expiresAt: Date.now() + LANDING_LOOKUP_TTL_MS, value });
            await writeEdgeLandingIds(request, slug, version, value, 31_536_000_000);
            return value;
          }
        }
      }
    } catch {
      // R2/cache failures retain the existing bounded Supabase fallback below.
    }
  }

  const now = Date.now();
  const cached = landingLookupCache.get(slug);
  if (cached && cached.expiresAt > now) return cached.value;
  if (cached) landingLookupCache.delete(slug);

  const pending = landingLookupInFlight.get(slug);
  if (pending) return pending;

  const load = (async () => {
    const edgeValue = await readEdgeLandingIds(request, slug, "fallback-v1");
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
    if (!error) await writeEdgeLandingIds(request, slug, "fallback-v1", value, ttlMs);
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
