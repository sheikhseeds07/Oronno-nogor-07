import { createFileRoute } from "@tanstack/react-router";
import { getRequestHeader, getRequestIP } from "@tanstack/react-start/server";
import { z } from "zod";
import { getTikTokPublicConfig, getTikTokStatus, sendTikTokEvent } from "@/lib/tiktok-events.server";

const EventSchema = z.object({
  event: z.enum(["PageView","ViewContent","Search","AddToCart","InitiateCheckout","Lead","Contact","Purchase"]),
  event_id: z.string().min(8).max(200),
  event_time: z.number().int().positive().optional(),
  event_source_url: z.string().url().max(2000).optional().nullable(),
  properties: z.record(z.unknown()).optional(),
  ttclid: z.string().max(1000).optional().nullable(),
  ttp: z.string().max(500).optional().nullable(),
  externalId: z.string().max(500).optional().nullable(),
  phone: z.string().max(100).optional().nullable(),
  clientIp: z.string().max(100).optional().nullable(),
  userAgent: z.string().max(1000).optional().nullable(),
});
type TikTokPublicConfigEdgeCache = {
  match(request: Request): Promise<Response | undefined>;
  put(request: Request, response: Response): Promise<void>;
};

const TIKTOK_PUBLIC_CONFIG_CACHE_KEY = new Request("https://oronno-internal-cache.invalid/tiktok-public-config-v1");
let tiktokPublicConfigMemoryCache: { response: Response; expiresAt: number } | null = null;
let tiktokPublicConfigPending: Promise<Response> | null = null;

function getTikTokPublicConfigEdgeCache(): TikTokPublicConfigEdgeCache | undefined {
  return (globalThis as { caches?: { default?: TikTokPublicConfigEdgeCache } }).caches?.default;
}

async function getCachedTikTokPublicConfig(): Promise<Response> {
  const cache = getTikTokPublicConfigEdgeCache();
  if (cache) {
    try {
      const hit = await cache.match(TIKTOK_PUBLIC_CONFIG_CACHE_KEY);
      if (hit) return hit;
    } catch {
      // Cache is an optimization only; fall back to the short isolate cache.
    }
  }

  const now = Date.now();
  if (tiktokPublicConfigMemoryCache && tiktokPublicConfigMemoryCache.expiresAt > now) {
    return tiktokPublicConfigMemoryCache.response.clone();
  }

  if (!tiktokPublicConfigPending) {
    tiktokPublicConfigPending = (async () => {
      const config = await getTikTokPublicConfig();
      // Enabled config uses the same five-minute freshness already advertised
      // to browsers. Disabled/error responses are cached only briefly.
      const ttlSeconds = config.enabled && config.pixel_id ? 300 : 30;
      const headers = {
        "Cache-Control": `public, max-age=${ttlSeconds}, s-maxage=${ttlSeconds}`,
      };
      const response = Response.json(config, { headers });
      tiktokPublicConfigMemoryCache = {
        response: response.clone(),
        expiresAt: Date.now() + ttlSeconds * 1000,
      };
      if (cache) {
        try {
          await cache.put(TIKTOK_PUBLIC_CONFIG_CACHE_KEY, response.clone());
        } catch {
          // Cache write failures must never disable the browser pixel.
        }
      }
      return response;
    })().finally(() => {
      tiktokPublicConfigPending = null;
    });
  }

  return (await tiktokPublicConfigPending).clone();
}

export const Route = createFileRoute("/api/public/tiktok-events")({
  server: { handlers: {
    GET: async ({ request }) => {
      const url = new URL(request.url);
      if (url.searchParams.get("status") === "1") return Response.json(await getTikTokStatus(), { headers: { "Cache-Control": "no-store" } });
      return getCachedTikTokPublicConfig();
    },
    POST: async ({ request }) => {
      try {
        const event = EventSchema.parse(await request.json());
        const result = await sendTikTokEvent({ ...event, clientIp: event.clientIp ?? getRequestIP({ xForwardedFor: true }) ?? null, userAgent: event.userAgent ?? getRequestHeader("user-agent") ?? null });
        return Response.json({ ok: result.ok, ...(result.message ? { message: result.message } : {}) }, { status: result.ok ? 200 : 503 });
      } catch (error) {
        if (error instanceof z.ZodError) return Response.json({ ok: false, error: "Invalid event" }, { status: 400 });
        return Response.json({ ok: false, error: "TikTok event delivery failed" }, { status: 503 });
      }
    },
  } },
});
