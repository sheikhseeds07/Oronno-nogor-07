import { logger } from "@/lib/logger";
import { createHash } from "crypto";
import { supabaseAdmin } from "@/lib/personal-supabase/client.server";
import { LIVE_DATABASE_KEY, LIVE_DATABASE_URL } from "@/lib/personal-supabase/client";

type FbConfig = {
  pixel_id?: string | null;
  access_token?: string | null;
  test_event_code?: string | null;
  test_event_code_present?: boolean;
  enabled?: boolean | null;
};

type AnyRecord = Record<string, unknown>;

function asRecord(value: unknown): AnyRecord {
  return value && typeof value === "object" && !Array.isArray(value) ? value as AnyRecord : {};
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function pickString(...values: unknown[]): string | null {
  for (const value of values) {
    const str = asString(value);
    if (str) return str;
  }
  return null;
}

function pickEnabled(...values: unknown[]): boolean {
  for (const value of values) {
    if (typeof value === "boolean") return value;
  }
  return true;
}

let cachedConfig: { value: FbConfig | null; at: number } | null = null;
let databaseDispatcherReady = false;

// Persist the non-secret readiness snapshot across Worker isolates in the same
// Cloudflare colo. Keep the same 15-minute freshness as the in-isolate cache.
type MetaStatusEdgeCache = {
  match(request: Request): Promise<Response | undefined>;
  put(request: Request, response: Response): Promise<void>;
};
const META_STATUS_CACHE_KEY = new Request("https://oronno-internal-cache.invalid/meta-capi-status-v1");

function getMetaStatusEdgeCache(): MetaStatusEdgeCache | undefined {
  return (globalThis as { caches?: { default?: MetaStatusEdgeCache } }).caches?.default;
}

async function readMetaCapiStatus(): Promise<unknown> {
  const cache = getMetaStatusEdgeCache();
  if (cache) {
    try {
      const hit = await cache.match(META_STATUS_CACHE_KEY);
      if (hit) return await hit.json();
    } catch {
      // Edge cache is an optimization only; fall back to the database.
    }
  }

  let data: unknown;
  try {
    const response = await fetch(`${LIVE_DATABASE_URL}/functions/v1/meta-capi-dispatch?action=status`, {
      method: "GET",
      headers: { apikey: LIVE_DATABASE_KEY },
      signal: AbortSignal.timeout(8_000),
    });
    if (!response.ok) {
      logger.error("[FB CAPI status lookup failed]", `HTTP ${response.status}`);
      return null;
    }
    data = await response.json();
  } catch (error) {
    logger.error("[FB CAPI status lookup failed]", error instanceof Error ? error.message : String(error));
    return null;
  }

  if (cache) {
    try {
      await cache.put(
        META_STATUS_CACHE_KEY,
        new Response(JSON.stringify(data), {
          headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=900" },
        }),
      );
    } catch {
      // Cache write failures must never affect Meta event delivery.
    }
  }
  return data;
}

function privilegedStatusReady(_cfg?: FbConfig | null): boolean {
  return databaseDispatcherReady;
}

async function loadFbConfig(): Promise<FbConfig | null> {
  const now = Date.now();
  if (cachedConfig && now - cachedConfig.at < 900_000) return cachedConfig.value;

  // This RPC returns only non-secret readiness and pixel metadata. The access
  // token never leaves the database; delivery is delegated to a server-only Edge Function.
  const rawStatus = await readMetaCapiStatus();
  const status = asRecord(rawStatus);
  databaseDispatcherReady = status.server_events_ready === true;
  const envPixelId = pickString(process.env["META_PIXEL_ID"], process.env["FACEBOOK_PIXEL_ID"], process.env["FB_PIXEL_ID"]);
  const value: FbConfig = {
    // The dispatcher sends CAPI events to the Supabase integration pixel.
    // Keep the browser pixel on that same ID so Meta can deduplicate Purchase events.
    pixel_id: pickString(status.pixel_id, envPixelId),
    access_token: databaseDispatcherReady ? "database-managed" : null,
    test_event_code_present: status.test_event_code_present === true,
    enabled: typeof status.enabled === "boolean" ? status.enabled : false,
  };
  cachedConfig = { value, at: now };
  return value;
}

// Browser Pixel initialization must not depend on the CAPI status Edge Function.
// Read only the public pixel ID and active switch directly from the integration row;
// the access token remains server-only and is never selected or returned here.
let publicPixelCache: { value: { pixel_id: string | null; enabled: boolean }; at: number } | null = null;
export async function getPublicPixelConfig(): Promise<{ pixel_id: string | null; enabled: boolean }> {
  const now = Date.now();
  if (publicPixelCache && now - publicPixelCache.at < 300_000) return publicPixelCache.value;
  const { data: row, error } = await supabaseAdmin
    .from("integrations")
    .select("config,is_active")
    .eq("name", "facebook_capi")
    .maybeSingle();
  if (error) {
    logger.error("[Meta Pixel public config lookup failed]", error.message);
  }
  const config = asRecord(row?.config);
  const rowPixelId = pickString(config.pixel_id, config.pixelId);
  // The worker reads integrations with the publishable key, so RLS can hide
  // the row even though facebook_capi is active (live: fb-pixel returned
  // enabled:false while CAPI status was ready, so the browser Pixel never
  // initialised for new visitors). A Pixel ID is public, not a secret: fall
  // back to env / the known production ID when the row is unreadable, but
  // still respect an explicit is_active=false on a readable row.
  if (row && row.is_active === false && rowPixelId) {
    const disabled = { pixel_id: rowPixelId, enabled: false };
    publicPixelCache = { value: disabled, at: now };
    return disabled;
  }
  const pixelId = rowPixelId
    ?? pickString(process.env["META_PIXEL_ID"], process.env["FACEBOOK_PIXEL_ID"], process.env["FB_PIXEL_ID"])
    ?? "571111475897245";
  const value = { pixel_id: pixelId, enabled: true };
  publicPixelCache = { value, at: now };
  return value;
}

/** Non-secret readiness snapshot so the pixel setup can be verified without leaking the token. */
export async function getCapiStatus() {
  const cfg = await loadFbConfig();
  return {
    enabled: cfg?.enabled !== false,
    pixel_id_present: !!cfg?.pixel_id,
    access_token_present: !!cfg?.access_token,
    test_event_code_present: !!cfg?.test_event_code || cfg?.test_event_code_present === true,
    server_events_ready: cfg?.enabled !== false && !!cfg?.pixel_id && (
      (!!cfg?.access_token && cfg.access_token !== "database-managed") || privilegedStatusReady(cfg)
    ),
  };
}

const sha256 = (s: string) => createHash("sha256").update(s.trim().toLowerCase()).digest("hex");

export type ServerEventPayload = {
  event_name: string;
  event_id: string;
  event_time?: number;
  event_source_url?: string | null;
  user_data?: Record<string, unknown>;
  custom_data?: Record<string, unknown>;
  clientIp?: string | null;
  userAgent?: string | null;
  fbp?: string | null;
  fbc?: string | null;
  externalId?: string | null;
  testMode?: boolean;
};

function buildUserData(payload: ServerEventPayload) {
  const userData = { ...(payload.user_data ?? {}) } as Record<string, unknown>;
  if (payload.clientIp) userData.client_ip_address = payload.clientIp;
  if (payload.userAgent) userData.client_user_agent = payload.userAgent;
  if (payload.fbp && !userData.fbp) userData.fbp = payload.fbp;
  if (payload.fbc && !userData.fbc) userData.fbc = payload.fbc;
  if (payload.externalId && !userData.external_id) userData.external_id = [sha256(payload.externalId)];
  return userData;
}

/** Send any supported website event to Meta CAPI with a direct server request and a database fallback. */

/** Send any supported website event to Meta CAPI with a direct server request and a durable Purchase retry fallback. */
export async function sendServerEvent(payload: ServerEventPayload): Promise<{ ok: boolean }> {
  // Do not drop Purchase events because a cached readiness/status lookup failed.
  // The server-only Edge Function validates configuration and durably queues Purchase failures.
  const now = Math.floor(Date.now() / 1000);
  const eventTime = payload.event_time && payload.event_time <= now + 60 && payload.event_time > now - 6 * 24 * 3600 ? payload.event_time : now;
  const body = {
    data: [{
      event_name: payload.event_name,
      event_time: eventTime,
      event_id: payload.event_id,
      action_source: "website",
      ...(payload.event_source_url ? { event_source_url: payload.event_source_url } : {}),
      user_data: buildUserData(payload),
      ...(payload.custom_data ? { custom_data: payload.custom_data } : {}),
    }],
    ...(payload.testMode && payload.event_name === "AddToCart" ? { test_mode: true } : {}),
  };

  try {
    const response = await fetch(`${LIVE_DATABASE_URL}/functions/v1/meta-capi-dispatch`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: LIVE_DATABASE_KEY,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(18_000),
    });
    const result = await response.json().catch(() => ({})) as { ok?: boolean; queued?: boolean; error?: string };
    if (response.ok && result.ok === true) return { ok: true };
    logger.error("[FB CAPI Edge dispatch failed]", { event: payload.event_name, eventId: payload.event_id, status: response.status, error: result.error ?? "dispatch failed" });
  } catch (error) {
    logger.error("[FB CAPI Edge dispatch exception]", { event: payload.event_name, eventId: payload.event_id, error: error instanceof Error ? error.message : String(error) });
  }
  return { ok: false };
}

export type PurchaseEventPayload = {
  orderId: string;
  value: number;
  currency?: string;
  phone?: string | null;
  email?: string | null;
  name?: string | null;
  city?: string;
  country: string;
  contents?: Array<{ id: string; quantity: number; price: number }>;
  clientIp?: string | null;
  userAgent?: string | null;
  fbp?: string | null;
  fbc?: string | null;
  eventSourceUrl?: string | null;
};


/**
 * Methi Mix's standalone landing checkout uses the public server client.
 * Its status lookup is intentionally permission-restricted, so dispatch this
 * one landing's Purchase directly to the server-only Edge Function. The
 * function validates the order/value and queues failed Purchase deliveries.
 */
export async function sendMethiMixPurchaseEvent(payload: PurchaseEventPayload): Promise<{ ok: boolean }> {
  const userData: Record<string, unknown> = {
    external_id: [sha256(payload.orderId)],
    country: [sha256(payload.country ?? "bd")],
  };
  if (payload.phone) {
    const digits = payload.phone.replace(/\D/g, "");
    if (digits) {
      const e164 = digits.startsWith("880") ? digits : digits.replace(/^0/, "880");
      userData.ph = [sha256(e164)];
      userData.external_id = [sha256(e164), sha256(payload.orderId)];
    }
  }
  if (payload.email && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(payload.email.trim())) userData.em = [sha256(payload.email)];
  if (payload.name) {
    const parts = payload.name.trim().split(/\s+/);
    if (parts[0]) userData.fn = [sha256(parts[0])];
    if (parts.length > 1) userData.ln = [sha256(parts.slice(1).join(" "))];
  }
  if (payload.city) userData.ct = [sha256(payload.city.replace(/[^a-zA-Z\u0980-\u09FF]/g, ""))];

  const event: ServerEventPayload = {
    event_name: "Purchase",
    event_id: payload.orderId,
    event_time: Math.floor(Date.now() / 1000),
    event_source_url: payload.eventSourceUrl,
    user_data: userData,
    fbp: payload.fbp ?? null,
    fbc: payload.fbc ?? null,
    clientIp: payload.clientIp,
    userAgent: payload.userAgent,
    custom_data: {
      currency: payload.currency ?? "BDT",
      value: Number(payload.value.toFixed(2)),
      order_id: payload.orderId,
      ...(payload.contents ? {
        contents: payload.contents.map((item) => ({ id: item.id, quantity: item.quantity, item_price: item.price })),
        content_type: "product",
        num_items: payload.contents.reduce((sum, item) => sum + item.quantity, 0),
      } : {}),
    },
  };
  const now = Math.floor(Date.now() / 1000);
  const eventTime = event.event_time && event.event_time <= now + 60 && event.event_time > now - 6 * 24 * 3600
    ? event.event_time
    : now;
  const body = {
    data: [{
      event_name: event.event_name,
      event_time: eventTime,
      event_id: event.event_id,
      action_source: "website",
      ...(event.event_source_url ? { event_source_url: event.event_source_url } : {}),
      user_data: buildUserData(event),
      ...(event.custom_data ? { custom_data: event.custom_data } : {}),
    }],
  };

  try {
    const response = await fetch(`${LIVE_DATABASE_URL}/functions/v1/meta-capi-dispatch`, {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: LIVE_DATABASE_KEY },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(18_000),
    });
    const result = await response.json().catch(() => ({})) as { ok?: boolean; queued?: boolean; error?: string };
    if (response.ok && result.ok === true) return { ok: true };
    logger.error("[Methi Mix Meta Purchase dispatch failed]", {
      eventId: payload.orderId, status: response.status, error: result.error ?? "dispatch failed",
    });
  } catch (error) {
    logger.error("[Methi Mix Meta Purchase dispatch exception]", {
      eventId: payload.orderId, error: error instanceof Error ? error.message : String(error),
    });
  }
  return { ok: false };
}

/** Purchase uses the order id as the shared browser/CAPI event_id for deduplication. */
export async function sendPurchaseEvent(payload: PurchaseEventPayload): Promise<void> {
  const userData: Record<string, unknown> = { external_id: [sha256(payload.orderId)], country: [sha256(payload.country ?? "bd")] };
  if (payload.phone) { const digits = payload.phone.replace(/\D/g, ""); if (digits) { const e164 = digits.startsWith("880") ? digits : digits.replace(/^0/, "880"); userData.ph = [sha256(e164)]; userData.external_id = [sha256(e164), sha256(payload.orderId)]; } }
  if (payload.email && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(payload.email.trim())) userData.em = [sha256(payload.email)];
  if (payload.name) { const parts = payload.name.trim().split(/\s+/); if (parts[0]) userData.fn = [sha256(parts[0])]; if (parts.length > 1) userData.ln = [sha256(parts.slice(1).join(" "))]; }
  if (payload.city) userData.ct = [sha256(payload.city.replace(/[^a-zA-Z\u0980-\u09FF]/g, ""))];

  await sendServerEvent({
    event_name: "Purchase",
    event_id: payload.orderId,
    event_source_url: payload.eventSourceUrl,
    user_data: userData,
    fbp: payload.fbp ?? null,
    fbc: payload.fbc ?? null,
    custom_data: {
      currency: payload.currency ?? "BDT",
      value: Number(payload.value.toFixed(2)),
      order_id: payload.orderId,
      ...(payload.contents ? {
        contents: payload.contents.map((c) => ({ id: c.id, quantity: c.quantity, item_price: c.price })),
        content_type: "product",
        num_items: payload.contents.reduce((sum, item) => sum + item.quantity, 0),
      } : {}),
    },
    clientIp: payload.clientIp,
    userAgent: payload.userAgent,
  });
}
