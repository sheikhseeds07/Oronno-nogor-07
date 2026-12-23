import { createHash } from "crypto";
import { logger } from "@/lib/logger";
import { createServerFn } from "@tanstack/react-start";
import { getCookie, getRequestHeader, setCookie } from "@tanstack/react-start/server";
import { getClientIp } from "@/lib/client-ip.server";
import { z } from "zod";
import { supabaseAdmin } from "@/lib/personal-supabase/client.server";
import { LIVE_DATABASE_KEY, LIVE_DATABASE_URL } from "@/lib/personal-supabase/client";
import { BLOCKED_ORDER_CODE, BLOCKED_ORDER_MESSAGE, COURIER_GUARD_CODE, COURIER_GUARD_MESSAGE } from "@/lib/order-block";


const PHONE_RE = /^01[3-9][0-9]{8}$/;
const normalizeBdPhoneServer = (value: string) => {
  const bn = "০১২৩৪৫৬৭৮৯";
  const ascii = String(value ?? "").replace(/[০-৯]/g, (digit) => String(bn.indexOf(digit)));
  const digits = ascii.replace(/\D/g, "");
  const local = digits.startsWith("880") ? "0" + digits.slice(3) : digits;
  return local;
};
const ORDER_DEVICE_COOKIE = "hng-device-id";

function getOrderDeviceId(): string | null {
  const value = getCookie(ORDER_DEVICE_COOKIE)?.trim() ?? "";
  if (value.length >= 6 && value.length <= 80) return value;
  const id = crypto.randomUUID();
  setCookie(ORDER_DEVICE_COOKIE, id, { path: "/", maxAge: 31536000, sameSite: "lax" });
  return id;
}

async function assertCustomerDeviceNotBlocked(deviceId: string | null) {
  const { data, error } = await supabaseAdmin.rpc("is_blocked_device" as never, { p_device_id: deviceId } as never);
  if (error) throw new Error("অর্ডার ব্লক স্ট্যাটাস যাচাই করা যায়নি");
  if (data === true) throw new Error(`${BLOCKED_ORDER_CODE}: ${BLOCKED_ORDER_MESSAGE}`);
}

async function assertCustomerNotBlocked(phone: string, deviceId: string | null) {
  // These checks are independent; run them together to remove one database round trip.
  const [phoneResult, deviceResult] = await Promise.all([
    supabaseAdmin.rpc("is_blocked_visitor", { p_ip: null, p_phone: phone } as never),
    supabaseAdmin.rpc("is_blocked_device" as never, { p_device_id: deviceId } as never),
  ]);
  if (phoneResult.error || deviceResult.error) throw new Error("অর্ডার ব্লক স্ট্যাটাস যাচাই করা যায়নি");
  if (phoneResult.data === true || deviceResult.data === true) {
    throw new Error(`${BLOCKED_ORDER_CODE}: ${BLOCKED_ORDER_MESSAGE}`);
  }
}


// --- Courier history guard (Hoorin) ---
// Binary rule, admin-configured in Order Security settings: when the phone has
// at least `courier_guard_min_parcels` parcels and its delivered ratio is below
// `courier_guard_success_percent`, the order is not accepted. The attempt is
// saved as an incomplete lead (team can call) and no Purchase event fires.
// New customers (no history) always pass. Any lookup failure fails open so a
// Hoorin outage never blocks legitimate orders.
type CourierOverall = { total: number; success: number; cancelled: number };

function parseCourierOverall(payload: unknown): CourierOverall {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return { total: 0, success: 0, cancelled: 0 };
  const found = new Map<string, CourierOverall>();
  const normalizeKey = (key: string) => key.toLowerCase().replace(/[^a-z0-9]/g, "");
  const totalKeys = new Set([
    "totalparcels","totaldelivery","totalparcel","total","totalparcelcount","totalparcelscount",
    "totalorders","parcelcount","ordercount","totalcount","allparcels",
  ]);
  const successKeys = new Set([
    "deliveredparcels","successfuldelivery","successparcel","success","delivered","deliveredparcel",
    "totaldelivered","deliveredcount","deliveredorders","successfulorders","successcount","completed","completedorders",
  ]);
  const cancelledKeys = new Set([
    "canceledparcels","canceleddelivery","cancelledparcels","cancelledparcel","cancelledparcelscount",
    "canceledparcel","cancelled","canceled","cancel","totalcancelled","cancelledcount","cancelledorders","canceledorders","cancelcount",
  ]);
  const nameKeys = new Set(["name","courier","couriername","provider","carrier","service","title"]);
  const skip = new Set(["data","summary","summaries","courierdata","couriers","courier","root","total","totals","overall","meta","result","response","payload","info","status","message","report","reports","details"]);
  const readNumber = (sources: Record<string, unknown>[], aliases: Set<string>) => {
    for (const source of sources) for (const [key,value] of Object.entries(source)) {
      if (aliases.has(normalizeKey(key)) && value !== null && value !== undefined && value !== "") {
        const n = Number(value);
        if (Number.isFinite(n)) return n;
      }
    }
    return 0;
  };
  const visit = (key: string, value: unknown, depth: number) => {
    if (!value || typeof value !== "object" || depth > 8) return;
    if (Array.isArray(value)) {
      for (const entry of value) if (entry && typeof entry === "object" && !Array.isArray(entry)) {
        const row = entry as Record<string, unknown>;
        visit(typeof row.name === "string" ? row.name : typeof row.courier === "string" ? row.courier : key, row, depth + 1);
      }
      return;
    }
    const row = value as Record<string, unknown>;
    const nested = [row.summary,row.stats,row.data,row.result]
      .filter((item): item is Record<string, unknown> => !!item && typeof item === "object" && !Array.isArray(item));
    const sources = [row,...nested];
    const total = readNumber(sources,totalKeys);
    const success = readNumber(sources,successKeys);
    const cancelled = readNumber(sources,cancelledKeys);
    const hasCounts = sources.some(source => Object.keys(source).some(k => totalKeys.has(normalizeKey(k)) || successKeys.has(normalizeKey(k)) || cancelledKeys.has(normalizeKey(k))));
    let rawName = "";
    for (const source of sources) {
      const hit = Object.entries(source).find(([k,v]) => nameKeys.has(normalizeKey(k)) && typeof v === "string" && v.trim());
      if (hit) { rawName = String(hit[1]).trim(); break; }
    }
    if (!rawName && !skip.has(normalizeKey(key)) && key !== "root") rawName = key;
    const normalizedName = normalizeKey(rawName);
    if (hasCounts && rawName && !skip.has(normalizedName)) {
      const previous = found.get(normalizedName);
      if (!previous || total > previous.total || (total === previous.total && success > previous.success)) {
        found.set(normalizedName,{total,success,cancelled});
      }
    }
    for (const [childKey,child] of Object.entries(row)) if (child && typeof child === "object") visit(childKey,child,depth+1);
  };
  visit("root",payload,0);
  let total = 0, success = 0, cancelled = 0;
  for (const stat of found.values()) { total += stat.total; success += stat.success; cancelled += stat.cancelled; }
  return { total, success, cancelled };
}

async function fetchCourierOverall(phone: string): Promise<CourierOverall | null> {
  // The checkout's publishable key cannot read RLS-protected courier tables.
  // Delegate lookup to the service-role Edge Function using a dedicated secret.
  const internalToken = String(process.env.LANDING_PURCHASE_DISPATCH_SECRET ?? "").trim();
  if (!internalToken) return null;
  const response = await fetch(`${LIVE_DATABASE_URL}/functions/v1/courier-history-bridge`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: LIVE_DATABASE_KEY,
      "x-courier-guard-token": internalToken,
    },
    body: JSON.stringify({ phone }),
    signal: AbortSignal.timeout(4500),
  });
  if (!response.ok) return null;
  const result = await response.json().catch(() => null) as {
    configured?: boolean; error?: string | null;
    overall?: { total?: number; success?: number; cancelled?: number };
  } | null;
  if (!result?.configured || result.error || !result.overall) return null;
  return { total: Number(result.overall.total) || 0, success: Number(result.overall.success) || 0, cancelled: Number(result.overall.cancelled) || 0 };
}

async function assertCourierGuard(input: {
  phone: string; name?: string | null; address?: string | null;
  deliveryFee: number; items: Array<Record<string, unknown>>;
  notes?: string | null; sourceUrl?: string | null; marketingSource?: string; fbc?: string | null;
}) {
  try {
    const [settingsResult, overall] = await Promise.all([
      supabaseAdmin.from("site_settings").select("settings").order("id", { ascending: true }).limit(10),
      fetchCourierOverall(input.phone),
    ]);
    const settings = (Array.isArray(settingsResult.data) ? settingsResult.data : []).reduce(
      (merged, row) => ({ ...merged, ...((row?.settings ?? {}) as Record<string, unknown>) }), {} as Record<string, unknown>);
    if (settings.courier_guard_enabled === false || !overall) return;
    const thresholdRaw = Number(settings.courier_guard_success_percent ?? 60);
    const threshold = Number.isFinite(thresholdRaw) ? Math.max(0, Math.min(100, thresholdRaw)) : 60;
    const minRaw = Number(settings.courier_guard_min_parcels ?? 5);
    const minParcels = Number.isFinite(minRaw) ? Math.max(1, Math.floor(minRaw)) : 5;
    const allCancelled = overall.total > 0 && overall.cancelled >= overall.total && overall.success === 0;
    const blockAll3 = settings.courier_guard_block_all_cancelled_3 !== false;
    const blockAll4 = settings.courier_guard_block_all_cancelled_4 !== false;
    const smallHistoryBlock = (overall.total === 3 && blockAll3) || (overall.total === 4 && blockAll4);
    if (!(allCancelled && smallHistoryBlock)) {
      if (overall.total < minParcels || threshold <= 0) return;
      const ratio = (overall.success / overall.total) * 100;
      if (ratio >= threshold) return;
    }
    // Blocked: keep as incomplete lead for a call, never create order/Purchase.
    const subtotal = input.items.reduce((sum, item) => sum + (item.is_freebie ? 0 : Number(item.price ?? 0) * Number(item.quantity ?? 1)), 0);
    await supabaseAdmin.rpc("upsert_incomplete_checkout", {
      p_phone: input.phone,
      p_ip: getClientIp(),
      p_customer_name: input.name ?? null,
      p_customer_address: input.address ?? null,
      p_delivery_zone: null,
      p_delivery_fee: input.deliveryFee,
      p_subtotal: subtotal,
      p_total: subtotal + input.deliveryFee,
      p_note: input.notes ?? null,
      p_items: input.items,
      p_marketing_source: resolveMarketingSource(input.marketingSource as never, input.sourceUrl, input.fbc),
      p_source_url: input.sourceUrl ?? null,
    } as never).then(() => undefined, () => undefined);
    throw new Error(`${COURIER_GUARD_CODE}: ${COURIER_GUARD_MESSAGE}`);
  } catch (err) {
    if (err instanceof Error && err.message.includes(COURIER_GUARD_CODE)) throw err;
    logger.warn("[courierGuard] lookup failed, allowing order:", err instanceof Error ? err.message : String(err));
  }
}

async function assertMinimumHomeOrder(items: Array<{ price: number; quantity: number; is_freebie?: boolean }>) {
  if (items.length === 1 && items[0].is_freebie === true && items[0].quantity === 1) return;
  const { data, error } = await supabaseAdmin.from("site_settings").select("settings").order("id", { ascending: true }).limit(10);
  if (error) throw new Error("ন্যূনতম অর্ডার সেটিংস যাচাই করা যায়নি");
  const rows = Array.isArray(data) ? data : [];
  const canonical = (rows[0]?.settings ?? {}) as Record<string, unknown>;
  // Keep the minimum enabled by default; only an explicit admin OFF switch disables it.
  if (canonical.minimum_home_order_enabled === false) return;
  const configured = Number(canonical.minimum_home_order ?? 200);
  const minimum = Number.isFinite(configured) ? Math.max(0, Math.floor(configured)) : 200;
  const subtotal = items.reduce((sum, item) => sum + Number(item.price) * Number(item.quantity), 0);
  if (minimum > 0 && subtotal < minimum) {
    const remaining = minimum - subtotal;
    throw new Error("ন্যূনতম ৳" + minimum + " টাকার পণ্য কিনতে হবে। আপনার বর্তমান মোট ৳" + subtotal + " — আরও ৳" + remaining + " টাকার পণ্য যোগ করুন।");
  }
}

const ItemSchema = z.object({ id: z.string().min(1).max(64), name: z.string().min(1).max(500), price: z.number().min(0).max(10_000_000), quantity: z.number().int().min(1).max(1000), is_freebie: z.boolean().optional() });
const BdPhoneSchema = z.preprocess(
  (value) => typeof value === "string" ? normalizeBdPhoneServer(value) : value,
  z.string().regex(PHONE_RE, "সঠিক ১১ ডিজিটের বাংলাদেশি মোবাইল নাম্বার দিন (01XXXXXXXXX)"),
);
// Optional email: empty or malformed input is dropped to null instead of
// rejecting the order — it only enriches Meta matching (hashed `em`) when the
// customer actually provides a usable address.
const OptionalEmailSchema = z.preprocess(
  (value) => {
    if (typeof value !== "string") return null;
    const email = value.trim().toLowerCase();
    return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) && email.length <= 255 ? email : null;
  },
  z.string().email().max(255).nullable(),
);
const InputSchema = z.object({ customer_name: z.string().min(1).max(255), customer_phone: BdPhoneSchema, alternative_phone: BdPhoneSchema.optional().nullable(), customer_address: z.string().min(1).max(1000), customer_email: OptionalEmailSchema.optional(), district: z.string().max(100).optional().nullable(), thana: z.string().max(100).optional().nullable(), notes: z.string().max(2000).optional().nullable(), delivery_fee: z.number().min(0).max(10000).default(50), items: z.array(ItemSchema).min(1).max(100), created_by: z.string().uuid().optional().nullable(), fbp: z.string().max(200).optional().nullable(), fbc: z.string().max(500).optional().nullable(), source_url: z.string().max(2000).optional().nullable(), marketing_source: z.enum(["facebook_ads","tiktok_ads","organic","direct","unknown"]).optional(), checkout_session_id: z.string().max(200).optional().nullable(), is_store_checkout: z.boolean().optional() });
type Input = z.infer<typeof InputSchema>;
const LandingOrderInputSchema = InputSchema.extend({ landing_slug: z.string().min(1).max(200) });


type OrderMarketingSource = "facebook_ads" | "tiktok_ads" | "organic" | "direct" | "unknown";

function classifyMarketingSourceFromUrl(rawUrl?: string | null): "facebook_ads" | "tiktok_ads" | "organic" | "direct" | null {
  if (!rawUrl) return null;
  try {
    const url = new URL(rawUrl);
    const params = url.searchParams;
    const utm = (params.get("utm_source") || "").trim().toLowerCase();
    const medium = (params.get("utm_medium") || "").trim().toLowerCase();
    const paidMedium = /^(paid|cpc|ppc|paid_social|paidsocial|ads|paid-social)$/.test(medium);
    if (params.get("fbclid") || (paidMedium && ["facebook", "facebook_ads", "meta", "meta_ads", "instagram", "instagram_ads", "fb", "ig"].includes(utm))) return "facebook_ads";
    if (params.get("ttclid") || (paidMedium && ["tiktok", "tiktok_ads", "tt"].includes(utm))) return "tiktok_ads";
    if (["google", "bing", "yahoo", "duckduckgo"].includes(utm)) return "organic";
    const host = url.hostname.toLowerCase();
    if (/(^|\.)((facebook|fb|instagram)\.com|fb\.me|tiktok\.com)$/.test(host)) return "organic";
    if (/(^|\.)((google|bing|yahoo|duckduckgo)\.)/.test(host)) return "organic";
  } catch { /* A missing or invalid URL is not fatal. */ }
  return null;
}

function recoverFacebookAttributionUrl(sourceUrl?: string | null, fbc?: string | null): string | null {
  if (!fbc) return null;
  const match = fbc.match(/^fb\.1\.(\d{10,13})\.(.+)$/);
  if (!match) return null;
  const clickTime = Number(match[1]);
  const age = Date.now() - clickTime;
  if (!Number.isFinite(clickTime) || age < 0 || age > 7 * 24 * 60 * 60 * 1000) return null;
  try {
    const raw = sourceUrl?.trim() || getRequestHeader("referer") || "https://sheikhseeds.com/checkout";
    const url = new URL(raw, "https://sheikhseeds.com");
    const allowed = new Set(["sheikhseeds.com", "www.sheikhseeds.com", "oronnonogor.com", "www.oronnonogor.com"]);
    if (!allowed.has(url.hostname.toLowerCase()) || url.searchParams.get("admin_preview") === "1") return null;
    const existingClick = url.searchParams.get("fbclid");
    if (existingClick && existingClick !== match[2]) return null;
    url.searchParams.set("fbclid", match[2]);
    return url.toString().slice(0, 2000);
  } catch { return null; }
}

function recoverTikTokAttributionUrl(sourceUrl?: string | null): string | null {
  const ttclid = getCookie("_ttclid")?.trim() ?? "";
  const capturedAt = Number(getCookie("_oronno_tiktok_attribution_at") ?? 0);
  const age = Date.now() - capturedAt;
  if (!Number.isFinite(capturedAt) || capturedAt <= 0 || age < 0 || age > 7 * 24 * 60 * 60 * 1000) return null;
  if (ttclid && !/^[-_a-zA-Z0-9.]{8,500}$/.test(ttclid)) return null;
  const allowed = new Set(["sheikhseeds.com", "www.sheikhseeds.com", "oronnonogor.com", "www.oronnonogor.com"]);
  const savedAttributionUrl = getCookie("_oronno_attribution_url_v2") ?? "";
  for (const raw of [sourceUrl, savedAttributionUrl, getRequestHeader("referer"), "https://sheikhseeds.com/checkout"]) {
    if (!raw) continue;
    try {
      const url = new URL(raw, "https://sheikhseeds.com");
      if (!allowed.has(url.hostname.toLowerCase()) || url.searchParams.get("admin_preview") === "1") continue;
      const existingClick = url.searchParams.get("ttclid");
      if (ttclid && existingClick && existingClick !== ttclid) continue;
      if (ttclid) url.searchParams.set("ttclid", ttclid);
      if (classifyMarketingSourceFromUrl(url.toString()) === "tiktok_ads") return url.toString().slice(0, 2000);
    } catch { /* Try the next trusted URL candidate. */ }
  }
  return null;
}

function recoverPaidAttributionUrl(sourceUrl?: string | null, fbc?: string | null): string | null {
  return recoverTikTokAttributionUrl(sourceUrl) ?? recoverFacebookAttributionUrl(sourceUrl, fbc);
}

function resolveMarketingSource(_inputSource?: string | null, sourceUrl?: string | null, fbc?: string | null): OrderMarketingSource {
  const fromUrl = classifyMarketingSourceFromUrl(sourceUrl);
  if (fromUrl) return fromUrl;
  if (recoverTikTokAttributionUrl(sourceUrl)) return "tiktok_ads";
  // A fresh, structurally valid FBC restores Meta attribution after SPA checkout navigation.
  if (recoverFacebookAttributionUrl(sourceUrl, fbc)) return "facebook_ads";
  const refererSource = classifyMarketingSourceFromUrl(getRequestHeader("referer"));
  if (refererSource) return refererSource;
  return "direct";
}

const sha256Normalized = (value: string) => createHash("sha256").update(value.trim().toLowerCase()).digest("hex");

function safeTrackingSourceUrl(raw?: string | null): string | null {
  if (!raw) return null;
  try {
    const url = new URL(raw);
    const allowed = new Set(["sheikhseeds.com","www.sheikhseeds.com","oronnonogor.com","www.oronnonogor.com"]);
    if (url.searchParams.get("admin_preview") === "1") return null;
    return allowed.has(url.hostname.toLowerCase()) ? url.toString().slice(0, 2000) : null;
  } catch { return null; }
}

function buildOrderTrackingPayloads(input: {
  orderId: string; value: number;
  items: Array<{ id: string; name?: string; price: number; quantity: number }>;
  phone: string; customerName: string; city?: string | null; email?: string | null;
  marketingSource: OrderMarketingSource; sourceUrl?: string | null;
  clientIp?: string | null; userAgent?: string | null;
  fbp?: string | null; fbc?: string | null; deviceId?: string | null;
}) {
  const sourceUrl = safeTrackingSourceUrl(input.sourceUrl);
  const trackingBlocked = (() => {
    try { return !!input.sourceUrl && new URL(input.sourceUrl).searchParams.get("admin_preview") === "1"; } catch { return false; }
  })();
  const digits = input.phone.replace(/\D/g, "");
  const e164 = digits.startsWith("880") ? digits : digits.replace(/^0/, "880");
  const nameParts = input.customerName.trim().split(/\s+/).filter(Boolean);
  const contents = input.items.map(item => ({ id: String(item.id), quantity: item.quantity, item_price: Number(item.price) }));
  // Server CAPI Purchase is prepared only when this order has verifiable
  // Facebook paid-click evidence; a marketing_source label alone is insufficient.
  const verifiedFacebookClick = (() => {
    if (input.marketingSource !== "facebook_ads" || !sourceUrl) return false;
    try {
      const url = new URL(sourceUrl);
      const fbclid = url.searchParams.get("fbclid");
      if (fbclid && input.fbc) {
        const match = input.fbc.match(/^fb\.1\.(\d{10,13})\.(.+)$/);
        if (match && match[2] === fbclid) {
          const age = Date.now() - Number(match[1]);
          if (age >= 0 && age <= 7 * 24 * 60 * 60 * 1000) return true;
        }
      }
      const utm = (url.searchParams.get("utm_source") || "").toLowerCase();
      const medium = (url.searchParams.get("utm_medium") || "").toLowerCase();
      return /^(paid|cpc|ppc|paid_social|paidsocial|ads|paid-social)$/.test(medium)
        && /^(facebook|facebook_ads|meta|meta_ads|instagram|instagram_ads|fb|ig)$/.test(utm);
    } catch { return false; }
  })();
  const metaBody = trackingBlocked || !verifiedFacebookClick ? null : {
    data: [{
      event_name: "Purchase", event_time: Math.floor(Date.now()/1000),
      event_id: input.orderId, action_source: "website",
      ...(sourceUrl ? { event_source_url: sourceUrl } : {}),
      user_data: {
        ...(e164 ? { ph: [sha256Normalized(e164)] } : {}),
        ...(input.email ? { em: [sha256Normalized(input.email)] } : {}),
        external_id: [sha256Normalized(e164 || input.orderId), sha256Normalized(input.orderId)],
        ...(nameParts[0] ? { fn: [sha256Normalized(nameParts[0])] } : {}),
        ...(nameParts.length>1 ? { ln: [sha256Normalized(nameParts.slice(1).join(" "))] } : {}),
        country: [sha256Normalized("bd")],
        ...(input.city ? { ct: [sha256Normalized(input.city.replace(/[^a-zA-Z\u0980-\u09FF]/g,""))] } : {}),
        ...(input.fbp ? { fbp: input.fbp } : {}),
        ...(input.fbc ? { fbc: input.fbc } : {}),
        ...(input.clientIp ? { client_ip_address: input.clientIp } : {}),
        ...(input.userAgent ? { client_user_agent: input.userAgent } : {}),
      },
      custom_data: {
        currency: "BDT", value: Number(input.value.toFixed(2)), order_id: input.orderId,
        contents, content_type: "product",
        num_items: input.items.reduce((sum,item)=>sum+item.quantity,0),
      },
    }],
  };
  let ttclid: string | null = getCookie("_ttclid") ?? null;
  try { const fromUrl=sourceUrl?new URL(sourceUrl).searchParams.get("ttclid"):null; if(fromUrl)ttclid=fromUrl; } catch {}
  const ttp = getCookie("_ttp") ?? null;
  const tiktokBody = !trackingBlocked && input.marketingSource === "tiktok_ads" ? {
    event: "Purchase", event_id: input.orderId, event_time: Math.floor(Date.now()/1000),
    ...(sourceUrl ? { event_source_url: sourceUrl } : {}),
    properties: {
      currency: "BDT", value: Number(input.value.toFixed(2)), order_id: input.orderId,
      contents: input.items.map(item=>({content_id:String(item.id),quantity:item.quantity,price:Number(item.price)})),
      content_type: "product",
    },
    ...(ttclid ? {ttclid}:{}), ...(ttp?{ttp}:{}),
    externalId: input.deviceId || input.orderId, phone: input.phone,
    ...(input.clientIp?{clientIp:input.clientIp}:{}), ...(input.userAgent?{userAgent:input.userAgent}:{}),
  } : null;
  return { metaBody, tiktokBody };
}

type LandingAddon = { product_id?: string | null; name?: string; price?: number; delivery_fee?: number | null };

const SEEDCOMBO_48_SLUGS = ["seedcombo-copy-mwanao76", "48-seed-combo-new"] as const;
const SEEDCOMBO_48_PRODUCT_ID = "4e66b185-981a-4a9d-b23f-23ec18a77c21";

async function resolveSeedcombo48Items(items: z.infer<typeof ItemSchema>[], sourceUrl?: string | null) {
  // Both landing pages intentionally share a catalog product ID, but each
  // page owns its own offer price. Resolve against the page in the submitted URL.
  if (!items.some((item) => item.id === SEEDCOMBO_48_PRODUCT_ID && !item.is_freebie)) return items;

  let requestedSlug: string = SEEDCOMBO_48_SLUGS[0];
  // Some checkout paths do not submit source_url. In that case the browser
  // request Referer still identifies the exact landing page that opened checkout.
  const candidates = [sourceUrl, getRequestHeader("referer")];
  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      const url = new URL(candidate);
      const pathParts = url.pathname.split("/").filter(Boolean);
      const pathSlug = pathParts.length === 2 && pathParts[0] === "landing"
        ? decodeURIComponent(pathParts[1])
        : "";
      if ((SEEDCOMBO_48_SLUGS as readonly string[]).includes(pathSlug)) {
        requestedSlug = pathSlug;
        break;
      }
    } catch {
      // Try the next trusted request URL candidate.
    }
  }

  const { data: landing, error } = await supabaseAdmin
    .from("landing_pages")
    .select("addons")
    .eq("slug", requestedSlug)
    .eq("is_published", true)
    .maybeSingle();
  if (error) throw new Error("৪৮ প্রকার বীজের অফারের দাম যাচাই করা যায়নি");
  const addons = Array.isArray(landing?.addons) ? landing.addons as LandingAddon[] : [];
  const offer = addons.find((item) => item.product_id === SEEDCOMBO_48_PRODUCT_ID);
  const price = Number(offer?.price);
  if (!offer || !Number.isFinite(price) || price <= 0) {
    throw new Error("৪৮ প্রকার বীজের অফারটি বর্তমানে সঠিকভাবে সেট করা নেই");
  }
  return items.map((item) => item.id === SEEDCOMBO_48_PRODUCT_ID && !item.is_freebie
    ? { ...item, name: String(offer.name || item.name), price }
    : item);
}

const LandingIntentInputSchema = z.object({
  checkout_session_id: z.string().uuid(),
  customer_name: z.string().min(1).max(255),
  customer_phone: BdPhoneSchema,
  alternative_phone: BdPhoneSchema.optional().nullable(),
  customer_address: z.string().min(1).max(1000),
  customer_email: OptionalEmailSchema.optional(),
  delivery_fee: z.number().min(0).max(10000),
  seed_items: z.array(ItemSchema).min(1).max(100),
  nutrimix_item: ItemSchema.optional().nullable(),
  notes: z.string().max(2000).optional().nullable(),
  fbp: z.string().max(200).optional().nullable(),
  fbc: z.string().max(500).optional().nullable(),
  source_url: z.string().max(2000).optional().nullable(),
  marketing_source: z.enum(["facebook_ads","tiktok_ads","organic","direct","unknown"]).optional(),
});
const LandingFinalizeInputSchema = z.object({
  intent_id: z.string().uuid(),
  include_nutrimix: z.boolean().default(false),
  emit_purchase: z.boolean().default(true),
  fbp: z.string().max(200).optional().nullable(),
  fbc: z.string().max(500).optional().nullable(),
  source_url: z.string().max(2000).optional().nullable(),
  marketing_source: z.enum(["facebook_ads","tiktok_ads","organic","direct","unknown"]).optional(),
});

const IncompleteInputSchema = z.object({ customer_name: z.string().max(255).optional().nullable(), customer_phone: BdPhoneSchema, customer_address: z.string().max(1000).optional().nullable(), delivery_zone: z.string().max(100).optional().nullable(), delivery_fee: z.number().min(0).max(10000), subtotal: z.number().min(0).max(10_000_000), total: z.number().min(0).max(10_000_000), note: z.string().max(2000).optional().nullable(), items: z.array(ItemSchema).min(1).max(100), source_url: z.string().max(2000).optional().nullable(), marketing_source: z.enum(["facebook_ads","tiktok_ads","organic","direct","unknown"]).optional() });


export const lookupCustomerByPhone = createServerFn({ method: "POST" }).inputValidator((input) => z.object({ phone: BdPhoneSchema }).parse(input)).handler(async ({ data }) => {
  // Public checkout must not query the private orders table with the publishable key.
  // This narrowly-scoped SECURITY DEFINER RPC returns only the latest name/address.
  const { data: customer, error } = await supabaseAdmin.rpc("lookup_checkout_customer_by_phone", {
    p_phone: data.phone,
  } as never);
  if (error) {
    logger.warn("[lookupCustomerByPhone] lookup unavailable:", error.message);
    return null;
  }
  return customer && typeof customer === "object"
    ? customer as { name: string | null; address: string | null }
    : null;
});

// Warm the existing shared courier-history cache while the customer fills the
// checkout form. The authoritative guard still runs again before order/intent
// creation; this preflight only moves the slow provider lookup off the click.
export const preflightCourierHistory = createServerFn({ method: "POST" })
  .inputValidator((input) => z.object({ phone: BdPhoneSchema }).parse(input))
  .handler(async ({ data }) => {
    await fetchCourierOverall(data.phone);
    return { ready: true };
  });


export const saveIncompleteCheckout = createServerFn({ method: "POST" }).inputValidator((input) => IncompleteInputSchema.parse(input)).handler(async ({ data }) => {
  const clientIp = getClientIp();
  // Keep incomplete-order snapshots aligned with the current 48-seed landing offer,
  // rather than the stale base products.price still carried by older browser carts.
  const authoritativeItems = await resolveSeedcombo48Items(data.items, data.source_url);
  const authoritativeSubtotal = authoritativeItems.reduce((sum, item) => sum + (item.is_freebie ? 0 : item.price * item.quantity), 0);
  const authoritativeTotal = authoritativeSubtotal + data.delivery_fee;
  const rpcArgs = {
    p_phone: data.customer_phone,
    p_ip: clientIp,
    p_customer_name: data.customer_name ?? null,
    p_customer_address: data.customer_address ?? null,
    p_delivery_zone: data.delivery_zone ?? null,
    p_delivery_fee: data.delivery_fee,
    p_subtotal: authoritativeSubtotal,
    p_total: authoritativeTotal,
    p_note: data.note ?? null,
    p_items: authoritativeItems,
    p_marketing_source: resolveMarketingSource(data.marketing_source, data.source_url, data.fbc),
    p_source_url: recoverPaidAttributionUrl(data.source_url, data.fbc) ?? data.source_url ?? null,
  };
  const { data: result, error } = await supabaseAdmin.rpc("upsert_incomplete_checkout", rpcArgs as never);
  if (!error) return result;
  if (/duplicate key value violates unique constraint.*incomplete_orders_phone_active_uq/i.test(error.message ?? "")) {
    // Retry through the SECURITY DEFINER upsert RPC; never update the protected table directly.
    const { data: retryResult, error: retryError } = await supabaseAdmin.rpc("upsert_incomplete_checkout", rpcArgs as never);
    if (retryError) logger.error("[saveIncompleteCheckout] duplicate recovery failed:", retryError.message);
    return retryError ? null : retryResult;
  }
  logger.error("[saveIncompleteCheckout] snapshot failed:", error.message);
  return null;
});



export const createLandingCheckoutIntent = createServerFn({ method: "POST" })
  .inputValidator((input) => LandingIntentInputSchema.parse(input))
  .handler(async ({ data }) => {
    const clientIp = getClientIp();
    const deviceId = getOrderDeviceId();
    const [_, authoritativeSeedItems] = await Promise.all([
      assertCustomerDeviceNotBlocked(deviceId),
      resolveSeedcombo48Items(data.seed_items, data.source_url),
    ]);
    await assertCourierGuard({ phone: data.customer_phone, name: data.customer_name, address: data.customer_address, deliveryFee: data.delivery_fee, items: authoritativeSeedItems as never, notes: data.notes ?? null, sourceUrl: data.source_url ?? null, marketingSource: data.marketing_source, fbc: data.fbc });
    const { data: intentId, error } = await supabaseAdmin.rpc("create_landing_checkout_intent_with_tracking" as never, {
      p_checkout_session_id: data.checkout_session_id,
      p_customer_name: data.customer_name,
      p_customer_phone: data.customer_phone,
      p_customer_address: data.customer_address,
      p_delivery_fee: data.delivery_fee,
      p_seed_items: authoritativeSeedItems,
      p_nutrimix_item: data.nutrimix_item ?? null,
      p_notes: data.notes ?? null,
      p_client_ip: clientIp,
      p_device_id: deviceId,
      p_alternative_phone: data.alternative_phone ?? null,
      p_fbp: data.fbp ?? null,
      p_fbc: data.fbc ?? null,
      p_user_agent: getRequestHeader("user-agent") ?? null,
      p_source_url: recoverPaidAttributionUrl(data.source_url, data.fbc) ?? data.source_url ?? null,
      p_marketing_source: resolveMarketingSource(data.marketing_source, data.source_url, data.fbc),
      p_customer_email: data.customer_email ?? null,
    } as never);
    if (error) {
      if (/blocked/i.test(error.message ?? "")) throw new Error(BLOCKED_ORDER_MESSAGE);
      throw new Error(error.message || "Checkout intent create failed");
    }
    if (!intentId || typeof intentId !== "string") throw new Error("Checkout intent create failed");
    return { id: intentId };
  });


async function finalizeCheckoutIntent(input: { intentId: string; includeNutrimix: boolean; homeCheckout: boolean; emitPurchase: boolean }) {
  const { data, error } = await supabaseAdmin.rpc("finalize_checkout_intent_fast" as never, {
    p_intent_id: input.intentId,
    p_include_nutrimix: input.includeNutrimix,
    p_home_checkout: input.homeCheckout,
    p_emit_purchase: input.emitPurchase,
  } as never);
  if (error) {
    if (/blocked/i.test(error.message ?? "")) throw new Error(BLOCKED_ORDER_MESSAGE);
    throw new Error(error.message || "Order create failed");
  }
  const result = data as { id?: string; marketing_source?: string } | null;
  if (!result?.id) throw new Error("Order create failed");
  const source = result.marketing_source;
  return { id: result.id, marketing_source: source === "facebook_ads" || source === "tiktok_ads" || source === "organic" || source === "direct" ? source as OrderMarketingSource : "unknown" as OrderMarketingSource };
}

export const finalizeLandingCheckoutIntent = createServerFn({ method: "POST" })
  .inputValidator((input) => LandingFinalizeInputSchema.parse(input))
  .handler(async ({ data }) => finalizeCheckoutIntent({
    intentId: data.intent_id, includeNutrimix: data.include_nutrimix,
    homeCheckout: false, emitPurchase: data.emit_purchase !== false,
  }));

export const finalizeHomeCheckoutIntent = createServerFn({ method: "POST" })
  .inputValidator((input) => LandingFinalizeInputSchema.parse(input))
  .handler(async ({ data }) => finalizeCheckoutIntent({
    intentId: data.intent_id, includeNutrimix: data.include_nutrimix,
    homeCheckout: true, emitPurchase: data.emit_purchase !== false,
  }));

const HomeCheckoutIntentInputSchema = z.object({
  checkout_session_id: z.string().uuid(),
  customer_name: z.string().min(1).max(255),
  customer_phone: BdPhoneSchema,
  alternative_phone: BdPhoneSchema.optional().nullable(),
  customer_address: z.string().min(1).max(1000),
  customer_email: OptionalEmailSchema.optional(),
  delivery_fee: z.number().min(0).max(10000),
  seed_items: z.array(ItemSchema).min(1).max(100),
  notes: z.string().max(2000).optional().nullable(),
  fbp: z.string().max(200).optional().nullable(),
  fbc: z.string().max(500).optional().nullable(),
  source_url: z.string().max(2000).optional().nullable(),
  marketing_source: z.enum(["facebook_ads","tiktok_ads","organic","direct","unknown"]).optional(),
});
export const createHomeCheckoutIntent = createServerFn({ method: "POST" })
  .inputValidator((input) => HomeCheckoutIntentInputSchema.parse(input))
  .handler(async ({ data }) => {
    const clientIp = getClientIp();
    const deviceId = getOrderDeviceId();
    const requestedFreebies = data.seed_items.filter((item) => item.is_freebie === true);
    const requestedFreebieCount = requestedFreebies.reduce((sum, item) => sum + item.quantity, 0);
    if (requestedFreebies.length > 1 || requestedFreebieCount > 1 || (requestedFreebies.length === 1 && requestedFreebies[0].quantity !== 1)) {
      throw new Error("এক অর্ডারে শুধু একটি ফ্রি বীজের প্যাকেট নেওয়া যাবে");
    }
    const seedProductIds = [...new Set(data.seed_items.map((item) => item.id))];
    if (seedProductIds.some((id) => !/^[0-9a-f-]{36}$/i.test(id))) throw new Error("শপের পণ্যের তথ্য যাচাই করা যায়নি");

    // Device, settings and product validation are independent. Fetch them in
    // parallel instead of making the customer wait through three round trips.
    const [_, settingsResult, productsResult] = await Promise.all([
      assertCustomerDeviceNotBlocked(deviceId),
      supabaseAdmin.from("site_settings").select("settings").order("id", { ascending: true }).limit(10),
      seedProductIds.length
        ? supabaseAdmin.from("products").select("id,name,price,sale_price,category_id,is_active,stock").in("id", seedProductIds)
        : Promise.resolve({ data: [], error: null }),
    ]);
    const { data: settingsRows, error: settingsError } = settingsResult;
    if (settingsError) throw new Error("অফার সেটিংস যাচাই করা যায়নি");
    const rows = Array.isArray(settingsRows) ? settingsRows : [];
    const settings = rows.reduce((merged, row) => ({ ...merged, ...((row?.settings ?? {}) as Record<string, unknown>) }), {} as Record<string, unknown>);
    const popupKeys = ["home_nutrimix_popup_enabled", "home_nutrimix_product_name", "home_nutrimix_product_price", "home_nutrimix_product_old_price", "home_nutrimix_product_image", "home_nutrimix_popup_heading", "home_nutrimix_popup_description", "home_nutrimix_accept_text", "home_nutrimix_decline_text"];
    for (const row of rows) { const rowSettings = (row?.settings ?? {}) as Record<string, unknown>; for (const key of popupKeys) if (key in rowSettings) settings[key] = rowSettings[key]; }
    const { data: seedProducts, error: seedProductsError } = productsResult;
    if (seedProductsError) throw new Error("পণ্যের দাম যাচাই করা যায়নি");
    const seedProductMap = new Map((seedProducts ?? []).map((product) => [product.id, product]));
    const seedCategoryIds = new Set(["8a87866b-6556-4320-92aa-18e72d5b57da", "8e74bf59-fc97-4992-9f10-f9e7f5808c32", "5edc0b7e-73c7-4380-863d-73b79347ab72", "dbc8403f-96ce-4496-9ff0-dde0b16d4c92"]);
    const authoritativeSeedItems = data.seed_items.map((item) => {
      const product = seedProductMap.get(item.id);
      if (!product || product.is_active === false) throw new Error("কার্টের একটি পণ্য বর্তমানে পাওয়া যাচ্ছে না");
      const isSeed = Boolean(product.category_id && seedCategoryIds.has(product.category_id));
      if (item.is_freebie && !isSeed) throw new Error("শুধু বীজের প্যাকেট ফ্রি নেওয়া যাবে");
      if (product.stock != null && Number(product.stock) < item.quantity) throw new Error(product.name + " পর্যাপ্ত স্টকে নেই");
      const salePrice = Number(product.sale_price);
      const regularPrice = Number(product.price);
      const price = item.is_freebie ? 0 : (Number.isFinite(salePrice) && salePrice > 0 ? salePrice : regularPrice);
      return { ...item, name: product.name, price, is_freebie: item.is_freebie === true };
    });
    const canonicalSettings = (rows[0]?.settings ?? {}) as Record<string, unknown>;
    if (canonicalSettings.minimum_home_order_enabled !== false) {
      const configuredMinimum = Number(canonicalSettings.minimum_home_order ?? 200);
      const minimum = Number.isFinite(configuredMinimum) ? Math.max(0, Math.floor(configuredMinimum)) : 200;
      const subtotal = authoritativeSeedItems.reduce((sum, item) => sum + Number(item.price) * Number(item.quantity), 0);
      const onlyFreeSeed = authoritativeSeedItems.length === 1 && authoritativeSeedItems[0].is_freebie === true && authoritativeSeedItems[0].quantity === 1;
      if (!onlyFreeSeed && minimum > 0 && subtotal < minimum) {
        throw new Error("ন্যূনতম ৳" + minimum + " টাকার পণ্য কিনতে হবে। আপনার বর্তমান মোট ৳" + subtotal + " — আরও ৳" + (minimum - subtotal) + " টাকার পণ্য যোগ করুন।");
      }
    }
    await assertCourierGuard({ phone: data.customer_phone, name: data.customer_name, address: data.customer_address, deliveryFee: data.delivery_fee, items: authoritativeSeedItems as never, notes: data.notes ?? null, sourceUrl: data.source_url ?? null, marketingSource: data.marketing_source, fbc: data.fbc });
    if (settings.home_nutrimix_popup_enabled !== true) throw new Error("NUTRIMIX অফারটি বর্তমানে চালু নেই");
    const name = String(settings.home_nutrimix_product_name || 'NUTRIMIX - "অনুখাদ্য" 200 GM').trim();
    const price = Number(settings.home_nutrimix_product_price ?? 200);
    if (!name || !Number.isFinite(price) || price <= 0 || price > 10000000) throw new Error("NUTRIMIX অফারের নাম বা দাম সঠিক নয়");
    const nutrimixItem = { id: "home-nutrimix-popup", name, price, quantity: 1 };
    const { data: intentId, error } = await supabaseAdmin.rpc("create_landing_checkout_intent_with_tracking" as never, {
      p_checkout_session_id: data.checkout_session_id,
      p_customer_name: data.customer_name.trim(),
      p_customer_phone: data.customer_phone,
      p_customer_address: data.customer_address.trim(),
      p_delivery_fee: Math.max(0, Math.floor(Number(settings.shop_fixed_delivery_fee ?? 150))),
      p_seed_items: authoritativeSeedItems,
      p_nutrimix_item: nutrimixItem,
      p_notes: data.notes ?? null,
      p_client_ip: clientIp,
      p_device_id: deviceId,
      p_alternative_phone: data.alternative_phone ?? null,
      p_fbp: data.fbp ?? null,
      p_fbc: data.fbc ?? null,
      p_user_agent: getRequestHeader("user-agent") ?? null,
      p_source_url: recoverPaidAttributionUrl(data.source_url, data.fbc) ?? data.source_url ?? null,
      p_marketing_source: resolveMarketingSource(data.marketing_source, data.source_url, data.fbc),
      p_customer_email: data.customer_email ?? null,
    } as never);
    if (error || !intentId || typeof intentId !== "string") throw new Error(error?.message || "Checkout intent create failed");
    return { id: intentId };
  });

export const placeOrder = createServerFn({ method: "POST" }).inputValidator((input: Input) => InputSchema.parse(input)).handler(async ({ data }) => {
  const customerPhone = data.customer_phone;
  const clientIp = getClientIp();
  const deviceId = getOrderDeviceId();

  // Resolve the landing delivery rule, fraud checks and seed-combo editor
  // price concurrently. None of these independent checks needs to block another.
  const sourceUrl = recoverPaidAttributionUrl(data.source_url ?? getRequestHeader("referer") ?? null, data.fbc) ?? data.source_url ?? getRequestHeader("referer") ?? null;
  const source = sourceUrl ? (() => { try { return new URL(sourceUrl); } catch { return null; } })() : null;
  const landingMatch = source?.pathname.match(/^\/landing\/([^/]+)\/?$/);
  const landingLookup = landingMatch
    ? supabaseAdmin.from("landing_pages").select("main_delivery_fee,delivery_inside,addons")
        .eq("slug", decodeURIComponent(landingMatch[1])).eq("is_published", true).maybeSingle()
    : Promise.resolve({ data: null, error: null });
  const [_, landingResult, resolvedItems] = await Promise.all([
    assertCustomerNotBlocked(customerPhone, deviceId),
    landingLookup,
    resolveSeedcombo48Items(data.items, sourceUrl),
  ]);
  await assertCourierGuard({ phone: customerPhone, name: data.customer_name, address: data.customer_address, deliveryFee: data.delivery_fee, items: resolvedItems as never, notes: data.notes ?? null, sourceUrl, marketingSource: data.marketing_source, fbc: data.fbc });

  let effectiveDeliveryFee = data.delivery_fee;
  if (!landingResult.error && landingResult.data) {
    const landing = landingResult.data;
    const addons = Array.isArray(landing.addons) ? landing.addons as LandingAddon[] : [];
    const requested = resolvedItems[0];
    const addon = requested
      ? addons.find((item) => item.product_id === requested.id || item.name === requested.name)
      : undefined;
    effectiveDeliveryFee = addon
      ? Number(addon.delivery_fee ?? landing.main_delivery_fee ?? landing.delivery_inside ?? 70)
      : Number(landing.main_delivery_fee ?? landing.delivery_inside ?? 70);
  }

  // Home NUTRIMIX is an independent, settings-backed order line. Never trust
  // the browser's name or price, and never resolve it through public.products.
  const HOME_NUTRIMIX_ITEM_ID = "home-nutrimix-popup";
  const requestedHomeNutrimix = data.items.filter((item) => item.id === HOME_NUTRIMIX_ITEM_ID);
  let orderItems = resolvedItems;
  if (requestedHomeNutrimix.length > 0) {
    if (requestedHomeNutrimix.length !== 1 || requestedHomeNutrimix[0].quantity !== 1) {
      throw new Error("NUTRIMIX অফারটি সঠিক নয়");
    }
    const { data: settingsRows, error: settingsError } = await supabaseAdmin
      .from("site_settings")
      .select("settings")
      .limit(10);
    if (settingsError) throw new Error("NUTRIMIX অফার যাচাই করা যায়নি");
    const rows = Array.isArray(settingsRows) ? settingsRows : [];
    const homeSettings = rows.reduce((merged, row) => ({ ...merged, ...((row?.settings ?? {}) as Record<string, unknown>) }), {} as Record<string, unknown>);
    const popupKeys = ["home_nutrimix_popup_enabled", "home_nutrimix_product_name", "home_nutrimix_product_price", "home_nutrimix_product_old_price", "home_nutrimix_product_image", "home_nutrimix_popup_heading", "home_nutrimix_popup_description", "home_nutrimix_accept_text", "home_nutrimix_decline_text"];
    for (const row of rows) { const rowSettings = (row?.settings ?? {}) as Record<string, unknown>; for (const key of popupKeys) if (key in rowSettings) homeSettings[key] = rowSettings[key]; }
    if (homeSettings.home_nutrimix_popup_enabled !== true) {
      throw new Error("NUTRIMIX অফারটি বর্তমানে চালু নেই");
    }
    const offerName = String(homeSettings.home_nutrimix_product_name || 'NUTRIMIX - "অনুখাদ্য" 200 GM').trim();
    const offerPrice = Number(homeSettings.home_nutrimix_product_price ?? 200);
    if (!offerName || !Number.isFinite(offerPrice) || offerPrice <= 0 || offerPrice > 10000000) {
      throw new Error("NUTRIMIX অফারের নাম বা দাম সঠিক নয়");
    }
    orderItems = data.items.map((item) => item.id === HOME_NUTRIMIX_ITEM_ID
      ? { ...item, name: offerName, price: offerPrice, quantity: 1 }
      : item);
  }

  // Shop checkout: validate the one-free-seed offer and every catalog price
  // against Supabase. Never trust a browser-supplied zero price or freebie flag.
  let minimumSettings: Record<string, unknown> = {};
  const isLandingCheckout = [data.source_url, getRequestHeader("referer")].some((raw) => {
    if (!raw) return false;
    try { return new URL(raw).pathname.startsWith("/landing/"); } catch { return false; }
  });
  const isShopCheckout = data.is_store_checkout === true && !isLandingCheckout;
  if (isShopCheckout) {
    const { data: settingsRow, error: settingsError } = await supabaseAdmin
      .from("site_settings").select("settings").order("id", { ascending: true }).limit(1).maybeSingle();
    if (settingsError) throw new Error("শপ সেটিংস যাচাই করা যায়নি");
    minimumSettings = (settingsRow?.settings ?? {}) as Record<string, unknown>;
    const freebieRows = orderItems.filter((item) => item.is_freebie === true);
    const freebieCount = freebieRows.reduce((sum, item) => sum + item.quantity, 0);
    if (freebieRows.length > 1 || freebieCount > 1 || (freebieRows.length === 1 && freebieRows[0].quantity !== 1)) {
      throw new Error("এক অর্ডারে শুধু একটি ফ্রি বীজের প্যাকেট নেওয়া যাবে");
    }

    const catalogItems = orderItems.filter((item) => item.id !== HOME_NUTRIMIX_ITEM_ID);
    const productIds = [...new Set(catalogItems.map((item) => item.id))];
    if (productIds.some((id) => !/^[0-9a-f-]{36}$/i.test(id))) throw new Error("শপের পণ্যের তথ্য যাচাই করা যায়নি");
    const { data: products, error: productsError } = productIds.length
      ? await supabaseAdmin.from("products").select("id,name,price,sale_price,category_id,is_active,stock").in("id", productIds)
      : { data: [], error: null };
    if (productsError) throw new Error("পণ্যের দাম যাচাই করা যায়নি");
    const productMap = new Map((products ?? []).map((product) => [product.id, product]));
    const seedCategoryIds = new Set(["8a87866b-6556-4320-92aa-18e72d5b57da", "8e74bf59-fc97-4992-9f10-f9e7f5808c32", "5edc0b7e-73c7-4380-863d-73b79347ab72", "dbc8403f-96ce-4496-9ff0-dde0b16d4c92"]);
    orderItems = orderItems.map((item) => {
      if (item.id === HOME_NUTRIMIX_ITEM_ID) return item;
      const product = productMap.get(item.id);
      if (!product || product.is_active === false) throw new Error("কার্টের একটি পণ্য বর্তমানে পাওয়া যাচ্ছে না");
      const isSeed = Boolean(product.category_id && seedCategoryIds.has(product.category_id));
      if (item.is_freebie && !isSeed) throw new Error("শুধু বীজের প্যাকেট ফ্রি নেওয়া যাবে");
      if (Number(product.stock ?? 0) < item.quantity) throw new Error(product.name + " পর্যাপ্ত স্টকে নেই");
      const salePrice = Number(product.sale_price);
      const regularPrice = Number(product.price);
      const authoritativePrice = Number.isFinite(salePrice) && salePrice > 0 ? salePrice : regularPrice;
      return { ...item, name: product.name, price: item.is_freebie ? 0 : authoritativePrice, is_freebie: item.is_freebie === true };
    });
    effectiveDeliveryFee = Math.max(0, Math.floor(Number(minimumSettings.shop_fixed_delivery_fee ?? 150)));
  }

  // Server-side minimum cart validation for regular store checkout.
  if (data.is_store_checkout === true || data.checkout_session_id) {
    if (Object.keys(minimumSettings).length === 0) {
      const { data: minimumRow, error: minimumSettingsError } = await supabaseAdmin.from("site_settings").select("settings").order("id", { ascending: true }).limit(1).maybeSingle();
      if (minimumSettingsError) throw new Error("ন্যূনতম অর্ডার সেটিংস যাচাই করা যায়নি");
      minimumSettings = (minimumRow?.settings ?? {}) as Record<string, unknown>;
    }
    const minimumEnabled = minimumSettings.minimum_home_order_enabled !== false;
    const configuredMinimum = Number(minimumSettings.minimum_home_order ?? 200);
    const minimumOrder = Number.isFinite(configuredMinimum) ? Math.max(0, Math.floor(configuredMinimum)) : 200;
    let checkedSubtotal = orderItems.filter((item) => !item.is_freebie).reduce((sum, item) => sum + item.price * item.quantity, 0);
    if (!isShopCheckout) {
      const productIds = [...new Set(orderItems
        .filter((item) => !item.is_freebie && item.id !== HOME_NUTRIMIX_ITEM_ID && /^[0-9a-f-]{36}$/i.test(item.id))
        .map((item) => item.id))];
      if (productIds.length > 0) {
        const { data: products, error: productsError } = await supabaseAdmin.from("products").select("id,price,sale_price").in("id", productIds);
        if (productsError) throw new Error("পণ্যের দাম যাচাই করা যায়নি");
        const productPrices = new Map((products ?? []).map((product) => [product.id, Number(product.sale_price) > 0 ? Number(product.sale_price) : Number(product.price)]));
        checkedSubtotal = orderItems.reduce((sum, item) => {
          if (item.is_freebie) return sum;
          if (item.id === HOME_NUTRIMIX_ITEM_ID) return sum + item.price * item.quantity;
          return sum + (productPrices.get(item.id) ?? item.price) * item.quantity;
        }, 0);
      }
    }
    const freebieCount = orderItems.filter((item) => item.is_freebie).reduce((sum, item) => sum + item.quantity, 0);
    const onlyFreeSeed = isShopCheckout && orderItems.length === 1 && freebieCount === 1 && orderItems[0].is_freebie === true && orderItems[0].quantity === 1 && checkedSubtotal === 0;
    if (minimumEnabled && minimumOrder > 0 && !onlyFreeSeed && checkedSubtotal < minimumOrder) {
      const remaining = Math.ceil(minimumOrder - checkedSubtotal);
      throw new Error(`ন্যূনতম অর্ডার ৳${minimumOrder}। আরও ৳${remaining} টাকার পণ্য যোগ করুন।`);
    }
  }

  const { data: orderId, error: orderError } = await supabaseAdmin.rpc("place_public_order", {
    p_customer_name: data.customer_name.trim(),
    p_customer_phone: customerPhone,
    p_customer_address: data.customer_address.trim(),
    p_delivery_fee: effectiveDeliveryFee,
    p_items: orderItems,
    p_notes: data.notes ?? null,
    p_client_ip: clientIp,
    p_device_id: deviceId,
    p_alternative_phone: data.alternative_phone ?? null,
  } as never);

  if (orderError) {
    const rpcMessage = orderError.message ?? "";
    if (/blocked/i.test(rpcMessage)) throw new Error(`${BLOCKED_ORDER_CODE}: ${BLOCKED_ORDER_MESSAGE}`);
    throw new Error(rpcMessage || "Order create failed");
  }
  if (!orderId || typeof orderId !== "string") throw new Error("Order create failed");
  // Persist attribution and hand Purchase delivery to database-backed queues.
  // The browser never waits for Meta Graph API or TikTok Events API responses.
  const marketingSource = resolveMarketingSource(data.marketing_source, data.source_url, data.fbc);
  const total = orderItems.reduce((sum, item) => sum + item.price * item.quantity, 0) + effectiveDeliveryFee;
  const tracking = buildOrderTrackingPayloads({
    orderId, value: total, items: orderItems, phone: customerPhone,
    customerName: data.customer_name, city: data.district ?? data.thana ?? null, email: data.customer_email ?? null,
    marketingSource, sourceUrl: recoverPaidAttributionUrl(data.source_url ?? getRequestHeader("referer") ?? null, data.fbc) ?? data.source_url ?? getRequestHeader("referer") ?? null,
    clientIp, userAgent: getRequestHeader("user-agent") ?? null,
    fbp: data.fbp ?? null, fbc: data.fbc ?? null, deviceId,
  });
  const { data: savedMarketingSource, error: trackingError } = await supabaseAdmin.rpc("finalize_web_order_tracking" as never, {
    p_order_id: orderId, p_marketing_source: marketingSource,
    p_meta_body: tracking.metaBody, p_tiktok_body: tracking.tiktokBody,
    p_customer_email: data.customer_email ?? null,
  } as never);
  if (trackingError) logger.error("[placeOrder] tracking queue failed:", trackingError.message);
  return {
    id: orderId,
    marketing_source: savedMarketingSource === "facebook_ads" || savedMarketingSource === "tiktok_ads" || savedMarketingSource === "organic" || savedMarketingSource === "direct"
      ? savedMarketingSource as OrderMarketingSource : marketingSource,
  };
});

export const placeLandingOrder = createServerFn({ method: "POST" }).inputValidator((input) => LandingOrderInputSchema.parse(input)).handler(async ({ data }) => {
  const customerPhone = data.customer_phone;
  const clientIp = getClientIp();
  const deviceId = getOrderDeviceId();
  // Fraud checks and the landing-offer lookup are independent; overlap their
  // database round trips without weakening either validation.
  const [_, pageResult] = await Promise.all([
    assertCustomerDeviceNotBlocked(deviceId),
    supabaseAdmin
      .from("landing_pages")
      .select("product_id,sale_price,regular_price,main_delivery_fee,addons")
      .eq("slug", data.landing_slug)
      .eq("is_published", true)
      .maybeSingle(),
  ]);
  const { data: page, error: pageError } = pageResult;
  if (pageError || !page) throw new Error("ল্যান্ডিং পেজের অফারটি পাওয়া যায়নি");

  // Resolve the linked catalog product directly by its FK. This avoids a
  // nullable nested PostgREST relation silently hiding a valid landing offer.
  let product: { id: string; name: string; price: number | string; sale_price: number | string | null; is_active: boolean } | null = null;
  if (page.product_id) {
    const { data: productRow, error: productError } = await supabaseAdmin
      .from("products")
      .select("id,name,price,sale_price,is_active")
      .eq("id", page.product_id)
      .maybeSingle();
    if (productError) throw new Error("ল্যান্ডিং পেজের পণ্যের তথ্য যাচাই করা যায়নি");
    if (productRow && productRow.is_active !== false) product = productRow;
  }
  const mainPrice = Number(page.sale_price ?? product?.sale_price ?? page.regular_price ?? product?.price ?? 0);
  const offers = [
    ...(page.product_id && product ? [{ id: page.product_id, name: product.name, price: mainPrice, deliveryFee: Number(page.main_delivery_fee ?? 70) }] : []),
    ...((Array.isArray(page.addons) ? page.addons : []) as LandingAddon[]).map((addon, index) => ({
      id: addon.product_id || `addon-${index}`,
      name: String(addon.name ?? ""),
      price: data.landing_slug === "methi-mix" ? mainPrice : Number(addon.price ?? 0),
      deliveryFee: addon.delivery_fee == null ? Number(page.main_delivery_fee ?? 70) : Number(addon.delivery_fee),
    })),
  ];
  const requested = data.items[0];
  const matchedOffer = data.items.length === 1 && requested
    ? offers.find((candidate) => candidate.id === requested.id || (!page.product_id && candidate.name === requested.name))
    : undefined;
  // This page's public R2 snapshot can briefly retain the previous linked
  // product ID after the admin product was relinked. For this single-package
  // landing page, resolve only to its current DB-linked product, never to the
  // stale browser ID or a client-supplied price.
  const offer = matchedOffer ?? (
    data.landing_slug === "shahi-gota-moshla" && data.items.length === 1 && requested && page.product_id
      ? offers.find((candidate) => candidate.id === page.product_id)
      : undefined
  );
  if (!requested || !offer || offer.price < 0 || offer.deliveryFee < 0) throw new Error("ল্যান্ডিং পেজের প্যাকেজটি সঠিক নয়");

  const items = [{ id: offer.id, name: offer.name, price: offer.price, quantity: requested.quantity }];
  const sourceUrl = recoverPaidAttributionUrl(data.source_url ?? getRequestHeader("referer") ?? null, data.fbc) ?? data.source_url ?? getRequestHeader("referer") ?? null;
  await assertCourierGuard({ phone: customerPhone, name: data.customer_name, address: data.customer_address, deliveryFee: offer.deliveryFee, items: items as never, notes: data.notes ?? null, sourceUrl, marketingSource: data.marketing_source, fbc: data.fbc });
  const { data: intentId, error: intentError } = await supabaseAdmin.rpc("create_landing_checkout_intent_with_tracking" as never, {
    p_checkout_session_id: crypto.randomUUID(),
    p_customer_name: data.customer_name.trim(),
    p_customer_phone: customerPhone,
    p_customer_address: data.customer_address.trim(),
    p_delivery_fee: offer.deliveryFee,
    p_seed_items: items,
    p_nutrimix_item: null,
    p_notes: data.notes ?? null,
    p_client_ip: clientIp,
    p_device_id: deviceId,
    p_alternative_phone: data.alternative_phone ?? null,
    p_fbp: data.fbp ?? null,
    p_fbc: data.fbc ?? null,
    p_user_agent: getRequestHeader("user-agent") ?? null,
    p_source_url: recoverPaidAttributionUrl(sourceUrl, data.fbc) ?? sourceUrl,
    p_marketing_source: resolveMarketingSource(data.marketing_source, sourceUrl, data.fbc),
    p_customer_email: data.customer_email ?? null,
  } as never);
  if (intentError || !intentId || typeof intentId !== "string") {
    const rpcMessage = intentError?.message ?? "";
    if (/blocked/i.test(rpcMessage)) throw new Error(`${BLOCKED_ORDER_CODE}: ${BLOCKED_ORDER_MESSAGE}`);
    throw new Error(rpcMessage || "Checkout intent create failed");
  }

  const { data: result, error: orderError } = await supabaseAdmin.rpc("finalize_checkout_intent_fast" as never, {
    p_intent_id: intentId, p_include_nutrimix: false,
    p_home_checkout: false, p_emit_purchase: true,
  } as never);
  if (orderError) {
    const rpcMessage = orderError.message ?? "";
    if (/blocked/i.test(rpcMessage)) throw new Error(`${BLOCKED_ORDER_CODE}: ${BLOCKED_ORDER_MESSAGE}`);
    throw new Error(rpcMessage || "Order create failed");
  }
  const order = result as { id?: string; marketing_source?: string } | null;
  if (!order?.id) throw new Error("Order create failed");
  const source = order.marketing_source;
  return { id: order.id, marketing_source: source === "facebook_ads" || source === "tiktok_ads" || source === "organic" || source === "direct" ? source as OrderMarketingSource : "unknown" };
});