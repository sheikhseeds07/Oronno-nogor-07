import { getFbContext, isMetaTestSession, isPixelTrackingBlocked, type MarketingSource } from "@/lib/fb-context";
import { safeUUID } from "@/lib/uuid";

type FbqArgs = unknown[];
type TikTokBridge = (event: string, properties?: Record<string, unknown>, eventId?: string) => string;
type Fbq = (...args: FbqArgs) => void;

type QueuedEvent = {
  event: string;
  params?: Record<string, unknown>;
  eventID: string;
  marketingSource?: MarketingSource;
};

const QUEUE_KEY = "oronno_fb_event_queue_v1";
const PIXEL_CACHE_KEY = "oronno_fb_pixel_id_v1";
const SENT_KEY = "oronno_fb_sent_ids_v1";
const MAX_QUEUE = 500;
const MAX_SENT_IDS = 200;
const DUPLICATE_WINDOW_MS = 750;
const SESSION_DEDUPE_KEY = "oronno_fb_session_events_v1";
let memoryQueue: QueuedEvent[] = [];
let mirrorEnabled = true;
const inFlight = new Set<string>();
const recentEvents = new Map<string, { id: string; at: number }>();

function getFbq(): Fbq | null {
  if (typeof window === "undefined") return null;
  const fbq = (window as unknown as { fbq?: Fbq & { callMethod?: unknown } }).fbq;
  // The bootstrap stub also exposes window.fbq, but it is not Meta's loaded
  // library. Never treat the stub as a successful browser delivery.
  return typeof fbq === "function" && typeof fbq.callMethod === "function" ? fbq : null;
}

function readQueue(): QueuedEvent[] {
  if (typeof window === "undefined") return memoryQueue;
  try {
    const parsed = JSON.parse(localStorage.getItem(QUEUE_KEY) ?? "[]");
    return Array.isArray(parsed) ? parsed.slice(-MAX_QUEUE) : [];
  } catch {
    return memoryQueue;
  }
}

function writeQueue(queue: QueuedEvent[]) {
  memoryQueue = queue.slice(-MAX_QUEUE);
  if (typeof window === "undefined") return;
  try { localStorage.setItem(QUEUE_KEY, JSON.stringify(memoryQueue)); } catch { /* ignore */ }
}

function readSentIds(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const parsed = JSON.parse(localStorage.getItem(SENT_KEY) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter((v) => typeof v === "string") : [];
  } catch {
    return [];
  }
}

function markSent(id: string) {
  if (typeof window === "undefined") return;
  try {
    const next = [...readSentIds().filter((v) => v !== id), id].slice(-MAX_SENT_IDS);
    localStorage.setItem(SENT_KEY, JSON.stringify(next));
  } catch { /* ignore */ }
}

function uuid() {
  return safeUUID() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}

export function getCachedPixelId() {
  if (typeof window === "undefined") return null;
  try { return localStorage.getItem(PIXEL_CACHE_KEY); } catch { return null; }
}

export function setCachedPixelId(pixelId: string | null) {
  if (typeof window === "undefined") return;
  try {
    if (pixelId) localStorage.setItem(PIXEL_CACHE_KEY, pixelId);
    else localStorage.removeItem(PIXEL_CACHE_KEY);
  } catch { /* ignore */ }
}

export function setCapiMirrorEnabled(enabled: boolean) { mirrorEnabled = enabled; }

const EXTERNAL_ID_KEY = "oronno_external_id_v1";
/** Stable anonymous browser id (random UUID, no PII); hashed server-side as external_id. */
function getStableExternalId(): string | null {
  try {
    const existing = localStorage.getItem(EXTERNAL_ID_KEY);
    if (existing && /^[0-9a-f-]{36}$/i.test(existing)) return existing;
    const id = safeUUID();
    if (id) localStorage.setItem(EXTERNAL_ID_KEY, id);
    return id;
  } catch { return null; }
}

type CapiRetryItem = {
  body: { event: Record<string, unknown>; test_mode?: boolean };
  attempts: number;
  createdAt: number;
  nextAt: number;
};
const CAPI_RETRY_KEY = "oronno_meta_capi_retry_v1";
const CAPI_RETRY_MAX = 250;
const CAPI_RETRY_TTL = 7 * 24 * 60 * 60 * 1000;
let memoryCapiRetryQueue: CapiRetryItem[] = [];
let capiRetryRunning = false;
let capiRetryTimer: number | null = null;

function readCapiRetryQueue(): CapiRetryItem[] {
  if (typeof window === "undefined") return memoryCapiRetryQueue;
  try {
    const value = JSON.parse(localStorage.getItem(CAPI_RETRY_KEY) ?? "[]");
    if (Array.isArray(value) && value.length) return value.filter((x) => x && x.body?.event?.event_id && Number.isFinite(x.createdAt) && Number.isFinite(x.nextAt)).slice(-CAPI_RETRY_MAX);
    return memoryCapiRetryQueue;
  } catch { return memoryCapiRetryQueue; }
}
function writeCapiRetryQueue(queue: CapiRetryItem[]) {
  memoryCapiRetryQueue = queue.slice(-CAPI_RETRY_MAX);
  if (typeof window === "undefined") return;
  try { localStorage.setItem(CAPI_RETRY_KEY, JSON.stringify(memoryCapiRetryQueue)); } catch { /* memory fallback remains available */ }
}
function scheduleCapiRetry(delay = 1000) {
  if (typeof window === "undefined" || capiRetryTimer !== null) return;
  capiRetryTimer = window.setTimeout(() => {
    capiRetryTimer = null;
    void flushCapiRetryQueue();
  }, delay);
}
async function flushCapiRetryQueue() {
  if (typeof window === "undefined" || capiRetryRunning || !mirrorEnabled || isPixelTrackingBlocked()) return;
  capiRetryRunning = true;
  try {
    const now = Date.now();
    const storedQueue = readCapiRetryQueue();
    const processedIds = new Set<string>(storedQueue.map((x) => String(x.body.event.event_id)));
    const queue = storedQueue.filter((x) => now - x.createdAt < CAPI_RETRY_TTL && x.attempts < 12);
    const pending: CapiRetryItem[] = [];
    for (let i = 0; i < queue.length; i++) {
      const eventId = String(queue[i].body.event.event_id);
      processedIds.add(eventId);
      const item = queue[i];
      if (item.nextAt > Date.now()) { pending.push(item); continue; }
      try {
        const response = await fetch("/api/public/fb-capi", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          keepalive: true,
          body: JSON.stringify(item.body),
        });
        if (!response.ok) throw new Error(`CAPI HTTP ${response.status}`);
      } catch {
        const attempts = item.attempts + 1;
        if (attempts < 12 && Date.now() - item.createdAt < CAPI_RETRY_TTL) {
          const delay = Math.min(30 * 60 * 1000, 5000 * 2 ** Math.min(attempts - 1, 9));
          pending.push({ ...item, attempts, nextAt: Date.now() + delay });
        }
      }
    }
    // Merge events added while this flush was in flight; never overwrite a newer enqueue.
    const newlyQueued = readCapiRetryQueue().filter((x) => !processedIds.has(String(x.body.event.event_id)));
    const merged = [...pending, ...newlyQueued].slice(-CAPI_RETRY_MAX);
    writeCapiRetryQueue(merged);
    if (merged.length) {
      const next = Math.max(1000, Math.min(...merged.map((x) => Math.max(0, x.nextAt - Date.now()))));
      scheduleCapiRetry(next);
    }
  } finally { capiRetryRunning = false; }
}
function mirrorToCapi(item: QueuedEvent) {
  if (!mirrorEnabled || typeof window === "undefined" || item.event === "Purchase" || isPixelTrackingBlocked()) return;
  // One server mirror per event_id per page, even if this module is
  // bundled twice: the mirror is the Deduplicated server row in Test
  // Events and must never appear twice either.
  const w = window as unknown as { __oronnoFbMirrorEventIds?: Set<string> };
  if (!w.__oronnoFbMirrorEventIds) w.__oronnoFbMirrorEventIds = new Set<string>();
  if (w.__oronnoFbMirrorEventIds.has(item.eventID)) return;
  w.__oronnoFbMirrorEventIds.add(item.eventID);
  const ctx = getFbContext();
  const body = {
    event: {
      event_name: item.event,
      event_id: item.eventID,
      event_time: Math.floor(Date.now() / 1000),
      event_source_url: ctx.source_url ?? window.location.href,
      custom_data: item.params ?? {},
      fbp: ctx.fbp,
      fbc: ctx.fbc,
      external_id: getStableExternalId(),
    },
    ...(item.event === "AddToCart" && isMetaTestSession() ? { test_mode: true } : {}),
  };
  const queue = readCapiRetryQueue();
  if (!queue.some((x) => x.body.event.event_id === item.eventID)) {
    queue.push({ body, attempts: 0, createdAt: Date.now(), nextAt: Date.now() });
    writeCapiRetryQueue(queue);
  }
  void flushCapiRetryQueue();
}
if (typeof window !== "undefined") {
  window.addEventListener("online", () => void flushCapiRetryQueue());
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") void flushCapiRetryQueue();
  });
  scheduleCapiRetry(1500);
}

// Window-level registry shared even if this module is bundled twice
// (duplicate chunks/mounts must never send the same event_id twice).
function globalSentIds(): Set<string> {
  const w = window as unknown as { __oronnoFbSentEventIds?: Set<string> };
  if (!w.__oronnoFbSentEventIds) w.__oronnoFbSentEventIds = new Set<string>();
  return w.__oronnoFbSentEventIds;
}

// The single Pixel ID browser events must go to. Set by FacebookPixel on
// init (config value wins over a stale cached ID). Sending with
// trackSingle instead of track means that even if a second Pixel ID was
// initialised earlier in the session, one event can only be delivered
// once, to this dataset.
export function setActivePixelId(pixelId: string) {
  if (typeof window === "undefined" || !pixelId) return;
  (window as unknown as { __oronnoFbActivePixelId?: string }).__oronnoFbActivePixelId = pixelId;
}
function getActivePixelId(): string | null {
  if (typeof window === "undefined") return null;
  const id = (window as unknown as { __oronnoFbActivePixelId?: string }).__oronnoFbActivePixelId;
  return typeof id === "string" && id ? id : null;
}

// Claim an event_id BEFORE sending, in both the window registry and
// localStorage. The localStorage claim is what stops a second tab, a
// duplicated module copy, or a queue replay after navigation from
// delivering the same browser event again (Test Events showed two
// Browser rows with one event_id for PageView/ViewContent/
// InitiateCheckout). Returns false when the id was already claimed.
function claimSentId(id: string): boolean {
  const sent = globalSentIds();
  if (sent.has(id)) return false;
  if (readSentIds().includes(id)) { sent.add(id); return false; }
  sent.add(id);
  markSent(id);
  return true;
}
function releaseSentId(id: string) {
  globalSentIds().delete(id);
  try {
    localStorage.setItem(SENT_KEY, JSON.stringify(readSentIds().filter((v) => v !== id)));
  } catch { /* ignore */ }
}

function sendBrowser(item: QueuedEvent, fbq: Fbq) {
  if (!claimSentId(item.eventID)) return true; // already sent: treat as done
  try {
    const pixelId = getActivePixelId();
    if (pixelId) fbq("trackSingle", pixelId, item.event, item.params ?? {}, { eventID: item.eventID });
    else fbq("track", item.event, item.params ?? {}, { eventID: item.eventID });
    return true;
  } catch {
    releaseSentId(item.eventID);
    return false;
  }
}

function hasVerifiedFacebookAdClick(): boolean {
  const ctx = getFbContext();
  if (!ctx.source_url) return false;
  try {
    const url = new URL(ctx.source_url);
    const fbclid = url.searchParams.get("fbclid");
    if (ctx.fbc) {
      const match = ctx.fbc.match(/^fb\.1\.(\d{10,13})\.(.+)$/);
      if (match) {
        const age = Date.now() - Number(match[1]);
        // The FBC cookie itself preserves the original click when checkout
        // has replaced the landing URL. If the URL still has fbclid, it must
        // match the cookie; otherwise a fresh FBC is sufficient evidence.
        if (age >= 0 && age <= 7 * 24 * 60 * 60 * 1000 && (!fbclid || match[2] === fbclid)) return true;
      }
    }
    const utm = (url.searchParams.get("utm_source") || "").toLowerCase();
    const medium = (url.searchParams.get("utm_medium") || "").toLowerCase();
    return /^(paid|cpc|ppc|paid_social|paidsocial|ads|paid-social)$/.test(medium)
      && /^(facebook|facebook_ads|meta|meta_ads|instagram|instagram_ads|fb|ig)$/.test(utm);
  } catch { return false; }
}

function enqueue(item: QueuedEvent) {
  writeQueue([...readQueue(), item]);
}

export function flushFbqQueue() {
  if (isPixelTrackingBlocked()) { writeQueue([]); return; }
  const fbq = getFbq();
  if (!fbq) return;
  const queue = readQueue();
  // Claim the persisted queue before sending anything: another tab or a
  // duplicated module copy flushing at the same moment then sees an
  // empty queue instead of replaying the same event_ids to the browser.
  if (queue.length) writeQueue([]);
  const remaining: QueuedEvent[] = [];
  const seenIds = new Set<string>();
  const sentIds = new Set(readSentIds());

  queue.forEach((item) => {
    // Queued Purchases carry the order UUID as eventID, so replaying them
    // after fbq loads is safe: Meta deduplicates against the server CAPI
    // event with the same event_id, and sentIds below blocks local repeats.
    // Old browser sessions may have persisted duplicate queue entries.
    // Never send the same event_id twice during a queue flush.
    if (item.event === "Purchase" && !isMetaTestSession() && (item.marketingSource !== "facebook_ads" || !hasVerifiedFacebookAdClick())) return;
    if (seenIds.has(item.eventID) || sentIds.has(item.eventID)) return;
    seenIds.add(item.eventID);
    // sendBrowser claims the event_id in localStorage before firing.
    if (!sendBrowser(item, fbq)) remaining.push(item);
  });
  // Keep failures plus anything enqueued while this flush was running.
  const merged = [...remaining];
  for (const item of readQueue()) {
    if (!merged.some((x) => x.eventID === item.eventID)) merged.push(item);
  }
  writeQueue(merged);
}

function sessionDedupeHit(event: string, params?: Record<string, unknown>): boolean {
  // InitiateCheckout fires once per session, full stop: the key deliberately
  // excludes pathname and content_ids, because form-in-view observers, package
  // changes, remounts and submit retries (sometimes with a different item ID
  // for the same offer) were each re-firing it within one session.
  // AddToCart is deduped for 20s per product to stop double-taps/effect
  // re-runs inflating the count, while still counting a genuine later re-add.
  // ViewContent is deduped for 30s per product to stop effect re-runs.
  if (typeof window === "undefined") return false;
  if (event !== "InitiateCheckout" && event !== "AddToCart" && event !== "ViewContent") return false;
  try {
    const ids = Array.isArray(params?.content_ids) ? (params.content_ids as unknown[]).join(",") : "";
    const key = event === "InitiateCheckout"
      ? "InitiateCheckout"
      : event === "AddToCart"
        ? `AddToCart:${ids}`
        : `${event}:${window.location.pathname}:${ids}`;
    const store = JSON.parse(sessionStorage.getItem(SESSION_DEDUPE_KEY) ?? "{}") as Record<string, number>;
    const ttl = event === "InitiateCheckout" ? Number.POSITIVE_INFINITY : event === "AddToCart" ? 20_000 : 30_000;
    if (store[key] && Date.now() - store[key] < ttl) return true;
    store[key] = Date.now();
    sessionStorage.setItem(SESSION_DEDUPE_KEY, JSON.stringify(store));
  } catch { /* dedupe is best-effort */ }
  return false;
}

// Cross-copy claim for events that must fire once per action even if
// this module is bundled twice or another tab races the same click.
// recentEvents/sessionStorage alone are per-module/per-tab, which let
// a second explicit AddToCart (different event_id) through; the
// window registry + localStorage timestamp close that path. Returns
// true when the key was already claimed inside the TTL.
const RECENT_CLAIMS_KEY = "oronno_fb_recent_claims_v1";
function recentClaimHit(key: string, ttlMs: number): boolean {
  if (typeof window === "undefined") return false;
  const now = Date.now();
  const w = window as unknown as { __oronnoFbRecentClaims?: Map<string, number> };
  if (!w.__oronnoFbRecentClaims) w.__oronnoFbRecentClaims = new Map<string, number>();
  const claimedAt = w.__oronnoFbRecentClaims.get(key);
  if (claimedAt && now - claimedAt < ttlMs) return true;
  try {
    const store = JSON.parse(localStorage.getItem(RECENT_CLAIMS_KEY) ?? "{}") as Record<string, number>;
    if (store[key] && now - store[key] < ttlMs) {
      w.__oronnoFbRecentClaims.set(key, store[key]);
      return true;
    }
    store[key] = now;
    for (const k of Object.keys(store)) {
      if (now - store[k] > 60_000) delete store[k];
    }
    localStorage.setItem(RECENT_CLAIMS_KEY, JSON.stringify(store));
  } catch { /* window claim below still applies */ }
  w.__oronnoFbRecentClaims.set(key, now);
  return false;
}

export function fbqTrack(event: string, params?: Record<string, unknown>, eventID?: string, verifiedPurchaseSource?: MarketingSource) {
  if (typeof window === "undefined" || isPixelTrackingBlocked()) { writeQueue([]); return ""; }
  const now = Date.now();
  const signature = `${event}:${typeof window !== "undefined" ? window.location.pathname + window.location.search : ""}:${JSON.stringify(params ?? {})}`;
  const recent = recentEvents.get(signature);
  const windowMs = event === "PageView" ? 2_000 : DUPLICATE_WINDOW_MS;
  if (!eventID && recent && now - recent.at < windowMs) return recent.id;
  if (!eventID && sessionDedupeHit(event, params)) return recent?.id ?? "";
  if (!eventID && event === "PageView"
    && recentClaimHit(`PageView:${window.location.pathname + window.location.search}`, 2_000)) {
    return recent?.id ?? "";
  }
  if (!eventID && event === "AddToCart") {
    const ids = Array.isArray(params?.content_ids) ? (params.content_ids as unknown[]).join(",") : "";
    if (recentClaimHit(`AddToCart:${ids}`, 20_000)) return recent?.id ?? "";
  }

  const id = eventID ?? uuid();
  // The order UUID eventID is shared with the server CAPI event for deduplication.
  // Source-specific gates below keep Meta and TikTok Purchase streams separate.
  const purchaseSource = event === "Purchase" ? verifiedPurchaseSource ?? "unknown" : null;
  // Meta Purchase requires both the server-confirmed source and fresh click
  // evidence. TikTok Purchase remains exclusive to the TikTok bridge.
  const sendToMeta = event !== "Purchase"
    || isMetaTestSession()
    || (purchaseSource === "facebook_ads" && hasVerifiedFacebookAdClick());
  const sendToTikTok = event !== "Purchase" || purchaseSource === "tiktok_ads";
  if (event === "Purchase" && !sendToMeta && !sendToTikTok) return "";
  if (inFlight.has(id) || readSentIds().includes(id)) return id;
  inFlight.add(id);
  recentEvents.set(signature, { id, at: now });
  window.setTimeout(() => inFlight.delete(id), DUPLICATE_WINDOW_MS);
  const item: QueuedEvent = { event, params, eventID: id, ...(event === "Purchase" ? { marketingSource: purchaseSource ?? undefined } : {}) };
  if (sendToMeta) {
    const fbq = getFbq();
    if (fbq) {
      // sendBrowser claims the event_id before firing; only a thrown
      // fbq call releases the claim and falls back to the queue.
      if (!sendBrowser(item, fbq)) enqueue(item);
    } else {
      // fbq not loaded yet: queue (including Purchase) for flush on ready.
      enqueue(item);
    }
  }
  // Purchase is never mirrored from browser to CAPI; the order backend is
  // the single server authority. Other events retain the existing mirror.
  mirrorToCapi(item);
  const tt = (window as unknown as { __oronnoTikTokTrack?: TikTokBridge }).__oronnoTikTokTrack;
  if (tt && sendToTikTok) tt(event, params ?? {}, id);
  return id;
}

export type PixelItem = { id: string; name?: string; price?: number; quantity?: number };
const toContentItems = (items: PixelItem[]) => items.map((i) => ({ id: i.id, quantity: i.quantity ?? 1, item_price: i.price ?? 0 }));

export function trackPageView() { return fbqTrack("PageView"); }
export function trackViewContent(item: PixelItem) {
  return fbqTrack("ViewContent", { content_ids: [item.id], content_name: item.name, content_type: "product", contents: toContentItems([item]), value: (item.price ?? 0) * (item.quantity ?? 1), currency: "BDT" });
}
export function trackAddToCart(item: PixelItem) {
  return fbqTrack("AddToCart", { content_ids: [item.id], content_name: item.name, content_type: "product", contents: toContentItems([item]), value: (item.price ?? 0) * (item.quantity ?? 1), currency: "BDT" });
}
export function trackInitiateCheckout(items: PixelItem[], value: number) {
  return fbqTrack("InitiateCheckout", { content_ids: items.map((i) => i.id), content_type: "product", contents: toContentItems(items), num_items: items.reduce((s, i) => s + (i.quantity ?? 1), 0), value, currency: "BDT" });
}
export function trackSearch(searchString: string) {
  return fbqTrack("Search", { search_string: searchString.slice(0, 200), content_type: "product" });
}
export function trackContact(params?: Record<string, unknown>) { return fbqTrack("Contact", params); }
export function trackLead(params?: Record<string, unknown>) { return fbqTrack("Lead", params); }

/**
 * Called only after a successful order response. The order UUID is passed
 * unchanged as Meta eventID and matches the server CAPI event_id.
 */
export function trackPurchase(items: PixelItem[], value: number, eventID: string, marketingSource?: MarketingSource) {
  // eventID (order UUID) is required: a fabricated id cannot deduplicate
  // against the server CAPI Purchase and would double-count the order.
  const id = typeof eventID === "string" ? eventID.trim() : "";
  if (!id) return "";
  const params = {
    content_ids: items.map((i) => i.id),
    content_type: "product",
    contents: toContentItems(items),
    num_items: items.reduce((s, i) => s + (i.quantity ?? 1), 0),
    value: Number(value.toFixed(2)),
    currency: "BDT",
    order_id: id,
  };
  try {
    // Seed the thank-you page so it renders instantly without a spinner
    // while the order details load in the background.
    sessionStorage.setItem("oronno_last_order_v1", JSON.stringify({ id, total: params.value, items: items.map((i) => ({ name: i.name ?? "", price: i.price ?? 0, quantity: i.quantity ?? 1 })) }));
  } catch { /* best-effort */ }
  return fbqTrack("Purchase", params, id, marketingSource ?? "unknown");
}
