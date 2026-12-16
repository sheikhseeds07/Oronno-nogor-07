import { getFbContext, type MarketingSource } from "@/lib/fb-context";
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

function mirrorToCapi(item: QueuedEvent) {
  if (!mirrorEnabled || typeof window === "undefined" || item.event === "Purchase") return;
  const ctx = getFbContext();
  void fetch("/api/public/fb-capi", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    keepalive: true,
    body: JSON.stringify({
      event: {
        event_name: item.event,
        event_id: item.eventID,
        event_time: Math.floor(Date.now() / 1000),
        event_source_url: ctx.source_url ?? window.location.href,
        custom_data: item.params ?? {},
        fbp: ctx.fbp,
        fbc: ctx.fbc,
      },
    }),
  }).catch(() => undefined);
}

function sendBrowser(item: QueuedEvent, fbq: Fbq) {
  try {
    fbq("track", item.event, item.params ?? {}, { eventID: item.eventID });
    return true;
  } catch {
    return false;
  }
}

function enqueue(item: QueuedEvent) {
  writeQueue([...readQueue(), item]);
}

export function flushFbqQueue() {
  const fbq = getFbq();
  if (!fbq) return;
  const queue = readQueue();
  const remaining: QueuedEvent[] = [];
  const seenIds = new Set<string>();
  const sentIds = new Set(readSentIds());

  queue.forEach((item) => {
    // Purchase is server-authoritative through CAPI. Never replay a persisted
    // browser Purchase: old sessions may contain synthetic/stale event IDs that
    // cannot be safely deduplicated against the order UUID. Drop every queued
    // Purchase; only a live checkout may send the browser copy immediately. 
    if (item.event === "Purchase") return;
    // Old browser sessions may have persisted duplicate queue entries.
    // Never send the same event_id twice during a queue flush.
    if (seenIds.has(item.eventID) || sentIds.has(item.eventID)) return;
    seenIds.add(item.eventID);
    if (sendBrowser(item, fbq)) {
      markSent(item.eventID);
      sentIds.add(item.eventID);
    } else {
      remaining.push(item);
    }
  });
  writeQueue(remaining);
}

export function fbqTrack(event: string, params?: Record<string, unknown>, eventID?: string, verifiedPurchaseSource?: MarketingSource) {
  const now = Date.now();
  const signature = `${event}:${JSON.stringify(params ?? {})}`;
  const recent = recentEvents.get(signature);
  if (!eventID && recent && now - recent.at < DUPLICATE_WINDOW_MS) return recent.id;

  const id = eventID ?? uuid();
  // Meta Purchase is strictly limited to orders whose server-returned source
  // is Facebook Ads. Organic, direct, unknown and TikTok orders must never
  // enter the browser Pixel queue or be sent to Meta.
  const purchaseSource = event === "Purchase" ? verifiedPurchaseSource ?? "unknown" : null;
  if (event === "Purchase" && purchaseSource !== "facebook_ads") return id;
  if (inFlight.has(id) || readSentIds().includes(id)) return id;
  inFlight.add(id);
  recentEvents.set(signature, { id, at: now });
  window.setTimeout(() => inFlight.delete(id), DUPLICATE_WINDOW_MS);
  const item: QueuedEvent = { event, params, eventID: id, ...(event === "Purchase" ? { marketingSource: purchaseSource ?? undefined } : {}) };
  const sendToMeta = true;
  const sendToTikTok = event !== "Purchase" || purchaseSource === "tiktok_ads";
  if (sendToMeta) {
    const fbq = getFbq();
    if (fbq) {
      if (sendBrowser(item, fbq)) markSent(id);
      else enqueue(item);
    } else if (event !== "Purchase") {
      // Do not persist Purchase for a later page-load replay. The server CAPI
      // dispatch remains authoritative when the browser Pixel is not ready.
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
export function trackPurchase(items: PixelItem[], value: number, eventID?: string, marketingSource?: MarketingSource) {
  const id = eventID ?? uuid();
  const params = {
    content_ids: items.map((i) => i.id),
    content_type: "product",
    contents: toContentItems(items),
    num_items: items.reduce((s, i) => s + (i.quantity ?? 1), 0),
    value: Number(value.toFixed(2)),
    currency: "BDT",
  };
  // Only server-confirmed Facebook Ads orders are eligible for Meta Purchase.
  // Server CAPI independently applies the same Facebook Ads attribution gate.
  return fbqTrack("Purchase", params, id, marketingSource ?? "unknown");
}
