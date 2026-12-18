import { logger } from "@/lib/logger";
import { createServerFn } from "@tanstack/react-start";
import { getCookie, getRequestHeader, getRequestIP, setCookie } from "@tanstack/react-start/server";
import { z } from "zod";
import { supabaseAdmin } from "@/lib/personal-supabase/client.server";
import { LIVE_DATABASE_KEY, LIVE_DATABASE_URL } from "@/lib/personal-supabase/client";
import { sendMethiMixPurchaseEvent, sendPurchaseEvent } from "@/lib/facebook-capi.server";
import { sendTikTokPurchase } from "@/lib/tiktok-events.server";
import { BLOCKED_ORDER_CODE, BLOCKED_ORDER_MESSAGE } from "@/lib/order-block";


const PHONE_RE = /^01[3-9][0-9]{8}$/;
const normalizeBdPhoneServer = (value: string) => {
  const bn = "০১২৩৪৫৬৭৮৯";
  const ascii = String(value ?? "").replace(/[০-৯]/g, (digit) => String(bn.indexOf(digit)));
  const digits = ascii.replace(/\D/g, "");
  const local = digits.startsWith("880") ? "0" + digits.slice(3) : digits;
  return local;
};
const ORDER_DEVICE_COOKIE = "hng-device-id";

async function saveLandingIntentTracking(input: {
  intentId: string;
  fbp?: string | null;
  fbc?: string | null;
  userAgent?: string | null;
  sourceUrl?: string | null;
  marketingSource?: string | null;
}): Promise<boolean> {
  const secret = process.env["LANDING_PURCHASE_DISPATCH_SECRET"]?.trim() ?? "";
  if (!secret) {
    logger.error("[landing intent tracking] private dispatch secret is not configured");
    return false;
  }
  try {
    const response = await fetch(`${LIVE_DATABASE_URL}/functions/v1/landing-intent-tracking`, {
      method: "POST",
      headers: {
        apikey: LIVE_DATABASE_KEY,
        "Content-Type": "application/json",
        "x-landing-dispatch-secret": secret,
      },
      body: JSON.stringify({
        intent_id: input.intentId,
        fbp: input.fbp ?? null,
        fbc: input.fbc ?? null,
        user_agent: input.userAgent ?? null,
        source_url: input.sourceUrl ?? null,
        marketing_source: input.marketingSource ?? null,
      }),
      signal: AbortSignal.timeout(8_000),
    });
    const result = await response.json().catch(() => null) as { ok?: boolean; error?: string } | null;
    if (!response.ok || result?.ok !== true) {
      logger.error("[landing intent tracking] private tracking rejected", result?.error ?? `HTTP ${response.status}`);
      return false;
    }
    return true;
  } catch (error) {
    logger.error("[landing intent tracking] private tracking request failed", error);
    return false;
  }
}

async function dispatchLandingPurchase(intentId: string, orderId: string): Promise<boolean> {
  const secret = process.env["LANDING_PURCHASE_DISPATCH_SECRET"]?.trim() ?? "";
  if (!secret) {
    logger.error("[landing purchase dispatch] private dispatch secret is not configured");
    return false;
  }

  try {
    const response = await fetch(`${LIVE_DATABASE_URL}/functions/v1/landing-purchase-dispatch`, {
      method: "POST",
      headers: {
        apikey: LIVE_DATABASE_KEY,
        "Content-Type": "application/json",
        "x-landing-dispatch-secret": secret,
      },
      body: JSON.stringify({ intent_id: intentId, order_id: orderId }),
      signal: AbortSignal.timeout(8_000),
    });
    const result = await response.json().catch(() => null) as {
      ok?: boolean;
      dispatched?: boolean;
      error?: string;
    } | null;
    if (!response.ok || result?.ok !== true || result.dispatched !== true) {
      logger.error("[landing purchase dispatch] private dispatch rejected", result?.error ?? `HTTP ${response.status}`);
      return false;
    }
    return true;
  } catch (error) {
    logger.error("[landing purchase dispatch] private dispatch request failed", error);
    return false;
  }
}


function getOrderDeviceId(): string | null {
  const value = getCookie(ORDER_DEVICE_COOKIE)?.trim() ?? "";
  if (value.length >= 6 && value.length <= 80) return value;
  const id = crypto.randomUUID();
  setCookie(ORDER_DEVICE_COOKIE, id, { path: "/", maxAge: 31536000, sameSite: "lax" });
  return id;
}

async function assertCustomerNotBlocked(phone: string, deviceId: string | null) {
  const { data: phoneBlocked, error: phoneError } = await supabaseAdmin.rpc("is_blocked_visitor", {
    p_ip: null, p_phone: phone,
  } as never);
  if (phoneError) throw new Error("অর্ডার ব্লক স্ট্যাটাস যাচাই করা যায়নি");
  const { data: deviceBlocked, error: deviceError } = await supabaseAdmin.rpc("is_blocked_device" as never, {
    p_device_id: deviceId,
  } as never);
  if (deviceError) throw new Error("ডিভাইস ব্লক স্ট্যাটাস যাচাই করা যায়নি");
  if (phoneBlocked === true || deviceBlocked === true) {
    throw new Error(`${BLOCKED_ORDER_CODE}: ${BLOCKED_ORDER_MESSAGE}`);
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
const InputSchema = z.object({ customer_name: z.string().min(1).max(255), customer_phone: BdPhoneSchema, alternative_phone: BdPhoneSchema.optional().nullable(), customer_address: z.string().min(1).max(1000), district: z.string().max(100).optional().nullable(), thana: z.string().max(100).optional().nullable(), notes: z.string().max(2000).optional().nullable(), delivery_fee: z.number().min(0).max(10000).default(50), items: z.array(ItemSchema).min(1).max(100), created_by: z.string().uuid().optional().nullable(), fbp: z.string().max(200).optional().nullable(), fbc: z.string().max(500).optional().nullable(), source_url: z.string().max(2000).optional().nullable(), marketing_source: z.enum(["facebook_ads","tiktok_ads","organic","direct","unknown"]).optional(), checkout_session_id: z.string().max(200).optional().nullable(), is_store_checkout: z.boolean().optional() });
type Input = z.infer<typeof InputSchema>;
const LandingOrderInputSchema = InputSchema.extend({ landing_slug: z.string().min(1).max(200) });


type OrderMarketingSource = "facebook_ads" | "tiktok_ads" | "organic" | "direct" | "unknown";

function classifyMarketingSourceFromUrl(rawUrl?: string | null): "facebook_ads" | "tiktok_ads" | "organic" | null {
  if (!rawUrl) return null;
  try {
    const url = new URL(rawUrl);
    const params = url.searchParams;
    const utm = (params.get("utm_source") || "").trim().toLowerCase();
    const medium = (params.get("utm_medium") || "").trim().toLowerCase();
    const paidMedium = /^(paid|cpc|ppc|paid_social|paidsocial|ads|paid-social)$/.test(medium);
    if (params.has("fbclid") || (paidMedium && ["facebook", "facebook_ads", "meta", "meta_ads", "instagram", "instagram_ads", "fb", "ig"].includes(utm))) return "facebook_ads";
    if (params.has("ttclid") || (paidMedium && ["tiktok", "tiktok_ads", "tt"].includes(utm))) return "tiktok_ads";
    if (["google", "bing", "yahoo", "duckduckgo"].includes(utm)) return "organic";
    const host = url.hostname.toLowerCase();
    if (/(^|\.)((facebook|fb|instagram)\.com|fb\.me|tiktok\.com)$/.test(host)) return "organic";
    if (/(^|\.)((google|bing|yahoo|duckduckgo)\.)/.test(host)) return "organic";
  } catch { /* A missing or invalid URL is not fatal. */ }
  return null;
}

function resolveMarketingSource(inputSource?: string | null, sourceUrl?: string | null): OrderMarketingSource {
  // An explicit paid click ID/UTM or a known search/platform referrer overrides stale client attribution.
  const fromUrl = classifyMarketingSourceFromUrl(sourceUrl);
  if (fromUrl) return fromUrl;
  if (inputSource === "facebook_ads" || inputSource === "tiktok_ads" || inputSource === "organic" || inputSource === "direct") return inputSource;
  // Keep the durable first-visit attribution ahead of platform click-id cookies:
  // both networks' cookies can coexist after a customer visits multiple ads.
  const saved = getCookie("_oronno_marketing_source_v2");
  if (saved === "facebook_ads" || saved === "tiktok_ads" || saved === "organic" || saved === "direct") return saved;
  const refererSource = classifyMarketingSourceFromUrl(getRequestHeader("referer"));
  if (refererSource) return refererSource;
  return "unknown";
}

async function callPrivateOrderAttribution(input: {
  action: "set" | "get";
  orderId: string;
  marketingSource?: OrderMarketingSource;
}): Promise<OrderMarketingSource> {
  const secret = process.env["LANDING_PURCHASE_DISPATCH_SECRET"]?.trim() ?? "";
  if (!secret) {
    logger.error("[order attribution] private bridge secret is not configured");
    return "unknown";
  }
  try {
    const response = await fetch(`${LIVE_DATABASE_URL}/functions/v1/order-attribution`, {
      method: "POST",
      headers: {
        apikey: LIVE_DATABASE_KEY,
        "Content-Type": "application/json",
        "x-landing-dispatch-secret": secret,
      },
      body: JSON.stringify({
        action: input.action,
        order_id: input.orderId,
        marketing_source: input.marketingSource ?? null,
      }),
      signal: AbortSignal.timeout(8_000),
    });
    const result = await response.json().catch(() => null) as {
      ok?: boolean;
      marketing_source?: string;
      error?: string;
    } | null;
    const source = result?.marketing_source;
    if (!response.ok || result?.ok !== true) {
      logger.error("[order attribution] private bridge rejected", result?.error ?? `HTTP ${response.status}`);
      return "unknown";
    }
    return source === "facebook_ads" || source === "tiktok_ads" || source === "organic" || source === "direct"
      ? source : "unknown";
  } catch (error) {
    logger.error("[order attribution] private bridge request failed", error);
    return "unknown";
  }
}

async function saveOrderMarketingSource(orderId: string, inputSource?: string | null, sourceUrl?: string | null): Promise<OrderMarketingSource> {
  const marketingSource = resolveMarketingSource(inputSource, sourceUrl);
  return await callPrivateOrderAttribution({ action: "set", orderId, marketingSource });
}

async function getOrderMarketingSource(orderId: string): Promise<OrderMarketingSource> {
  return await callPrivateOrderAttribution({ action: "get", orderId });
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

export const saveIncompleteCheckout = createServerFn({ method: "POST" }).inputValidator((input) => IncompleteInputSchema.parse(input)).handler(async ({ data }) => {
  const clientIp = getRequestIP({ xForwardedFor: true }) ?? null;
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
    p_marketing_source: resolveMarketingSource(data.marketing_source, data.source_url),
    p_source_url: data.source_url ?? null,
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


export const createLandingCheckoutIntent = createServerFn({ method: "POST" }).inputValidator((input) => LandingIntentInputSchema.parse(input)).handler(async ({ data }) => {
  const clientIp = getRequestIP({ xForwardedFor: true }) ?? null;
  const deviceId = getOrderDeviceId();
  await assertCustomerNotBlocked(data.customer_phone, deviceId);
  const authoritativeSeedItems = await resolveSeedcombo48Items(data.seed_items, data.source_url);
  const { data: intentId, error } = await supabaseAdmin.rpc("create_landing_checkout_intent", {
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
  } as never);
  if (error) {
    if (/blocked/i.test(error.message ?? "")) throw new Error(BLOCKED_ORDER_MESSAGE);
    throw new Error(error.message || "Checkout intent create failed");
  }
  if (!intentId || typeof intentId !== "string") throw new Error("Checkout intent create failed");
  // Persist ad-click details through the private service-role bridge so the
  // public checkout request never needs EXECUTE on the privileged tracking RPC.
  await saveLandingIntentTracking({
    intentId,
    fbp: data.fbp,
    fbc: data.fbc,
    userAgent: getRequestHeader("user-agent") ?? null,
    sourceUrl: data.source_url,
    marketingSource: data.marketing_source,
  });
  return { id: intentId };
});

export const finalizeLandingCheckoutIntent = createServerFn({ method: "POST" }).inputValidator((input) => LandingFinalizeInputSchema.parse(input)).handler(async ({ data }) => {
  const { data: intentBlocked, error: intentBlockError } = await supabaseAdmin.rpc("is_landing_checkout_intent_blocked" as never, {
    p_intent_id: data.intent_id,
  } as never);
  if (intentBlockError) {
    logger.error("[finalizeLandingCheckoutIntent] block check failed:", intentBlockError.message);
    throw new Error("ডিভাইস ব্লক স্ট্যাটাস যাচাই করা যায়নি");
  }
  if (intentBlocked === true) throw new Error(`${BLOCKED_ORDER_CODE}: ${BLOCKED_ORDER_MESSAGE}`);

  // The 48-seed price is already resolved before the checkout intent is created.
  // Do not read landing_checkout_intents directly here: public checkout uses the
  // dedicated RPC for this table, and direct REST access is not granted.

  const { data: orderId, error } = await supabaseAdmin.rpc("finalize_landing_checkout_intent", {
    p_intent_id: data.intent_id,
    p_include_nutrimix: data.include_nutrimix,
  } as never);
  if (error) {
    if (/blocked/i.test(error.message ?? "")) throw new Error(BLOCKED_ORDER_MESSAGE);
    throw new Error(error.message || "Order create failed");
  }
  if (!orderId || typeof orderId !== "string") throw new Error("Order create failed");
  // finalize_landing_checkout_intent copies the durable attribution saved on
  // the checkout intent. Do not overwrite it with a late "unknown" browser value.

  // The database reads the finalized intent/order and dispatches only when the
  // supplied order ID is exactly linked to this intent. No private table reads
  // or customer PII are exposed to the publishable-key server client.
  if (data.emit_purchase !== false) {
    const dispatched = await dispatchLandingPurchase(data.intent_id, orderId);
    if (!dispatched) {
      logger.error("[finalizeLandingCheckoutIntent] CAPI dispatch failed: private dispatch rejected");
    }
  }

  const marketingSource = await getOrderMarketingSource(orderId);
  return { id: orderId, marketing_source: marketingSource };
});


// Home-store checkout uses a dedicated database finalizer that enforces the
// minimum inside the same transaction that creates the order. Landing pages
// continue using finalizeLandingCheckoutIntent and remain exempt.
export const finalizeHomeCheckoutIntent = createServerFn({ method: "POST" })
  .inputValidator((input) => LandingFinalizeInputSchema.parse(input))
  .handler(async ({ data }) => {
    const { data: intentBlocked, error: intentBlockError } = await supabaseAdmin.rpc("is_landing_checkout_intent_blocked" as never, {
      p_intent_id: data.intent_id,
    } as never);
    if (intentBlockError) {
      logger.error("[finalizeHomeCheckoutIntent] block check failed:", intentBlockError.message);
      throw new Error("ডিভাইস ব্লক স্ট্যাটাস যাচাই করা যায়নি");
    }
    if (intentBlocked === true) throw new Error(`${BLOCKED_ORDER_CODE}: ${BLOCKED_ORDER_MESSAGE}`);

    const { data: orderId, error } = await supabaseAdmin.rpc("finalize_home_checkout_intent" as never, {
      p_intent_id: data.intent_id,
      p_include_nutrimix: data.include_nutrimix,
    } as never);
    if (error) {
      if (/blocked/i.test(error.message ?? "")) throw new Error(BLOCKED_ORDER_MESSAGE);
      throw new Error(error.message || "Order create failed");
    }
    if (!orderId || typeof orderId !== "string") throw new Error("Order create failed");

    if (data.emit_purchase !== false) {
      const dispatched = await dispatchLandingPurchase(data.intent_id, orderId);
      if (!dispatched) {
        logger.error("[finalizeHomeCheckoutIntent] CAPI dispatch failed: private dispatch rejected");
      }
    }
    const marketingSource = await getOrderMarketingSource(orderId);
    return { id: orderId, marketing_source: marketingSource };
  });


const HomeCheckoutIntentInputSchema = z.object({
  checkout_session_id: z.string().uuid(),
  customer_name: z.string().min(1).max(255),
  customer_phone: BdPhoneSchema,
  alternative_phone: BdPhoneSchema.optional().nullable(),
  customer_address: z.string().min(1).max(1000),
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
    const clientIp = getRequestIP({ xForwardedFor: true }) ?? null;
    const deviceId = getOrderDeviceId();
    await assertCustomerNotBlocked(data.customer_phone, deviceId);
    const { data: settingsRows, error: settingsError } = await supabaseAdmin.from("site_settings").select("settings").order("id", { ascending: true }).limit(10);
    if (settingsError) throw new Error("অফার সেটিংস যাচাই করা যায়নি");
    const rows = Array.isArray(settingsRows) ? settingsRows : [];
    const settings = rows.reduce((merged, row) => ({ ...merged, ...((row?.settings ?? {}) as Record<string, unknown>) }), {} as Record<string, unknown>);
    const popupKeys = ["home_nutrimix_popup_enabled", "home_nutrimix_product_name", "home_nutrimix_product_price", "home_nutrimix_product_old_price", "home_nutrimix_product_image", "home_nutrimix_popup_heading", "home_nutrimix_popup_description", "home_nutrimix_accept_text", "home_nutrimix_decline_text"];
    for (const row of rows) { const rowSettings = (row?.settings ?? {}) as Record<string, unknown>; for (const key of popupKeys) if (key in rowSettings) settings[key] = rowSettings[key]; }

    const requestedFreebies = data.seed_items.filter((item) => item.is_freebie === true);
    const requestedFreebieCount = requestedFreebies.reduce((sum, item) => sum + item.quantity, 0);
    if (requestedFreebies.length > 1 || requestedFreebieCount > 1 || (requestedFreebies.length === 1 && requestedFreebies[0].quantity !== 1)) {
      throw new Error("এক অর্ডারে শুধু একটি ফ্রি বীজের প্যাকেট নেওয়া যাবে");
    }
    const seedProductIds = [...new Set(data.seed_items.map((item) => item.id))];
    if (seedProductIds.some((id) => !/^[0-9a-f-]{36}$/i.test(id))) throw new Error("শপের পণ্যের তথ্য যাচাই করা যায়নি");
    const { data: seedProducts, error: seedProductsError } = seedProductIds.length
      ? await supabaseAdmin.from("products").select("id,name,price,sale_price,category_id,is_active,stock").in("id", seedProductIds)
      : { data: [], error: null };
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
    await assertMinimumHomeOrder(authoritativeSeedItems);
    if (settings.home_nutrimix_popup_enabled !== true) throw new Error("NUTRIMIX অফারটি বর্তমানে চালু নেই");
    const name = String(settings.home_nutrimix_product_name || 'NUTRIMIX - "অনুখাদ্য" 200 GM').trim();
    const price = Number(settings.home_nutrimix_product_price ?? 200);
    if (!name || !Number.isFinite(price) || price <= 0 || price > 10000000) throw new Error("NUTRIMIX অফারের নাম বা দাম সঠিক নয়");
    const nutrimixItem = { id: "home-nutrimix-popup", name, price, quantity: 1 };
    const { data: intentId, error } = await supabaseAdmin.rpc("create_landing_checkout_intent", {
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
    } as never);
    if (error || !intentId || typeof intentId !== "string") throw new Error(error?.message || "Checkout intent create failed");
    await saveLandingIntentTracking({
      intentId,
      fbp: data.fbp,
      fbc: data.fbc,
      userAgent: getRequestHeader("user-agent") ?? null,
      sourceUrl: data.source_url,
      marketingSource: data.marketing_source,
    });
    return { id: intentId };
  });

export const placeOrder = createServerFn({ method: "POST" }).inputValidator((input: Input) => InputSchema.parse(input)).handler(async ({ data }) => {
  const customerPhone = data.customer_phone;
  const clientIp = getRequestIP({ xForwardedFor: true }) ?? null;
  const deviceId = getOrderDeviceId();

  // Landing pages own their delivery charge. Resolve it server-side from the
  // landing configuration so a generic checkout fallback (e.g. ৳50) can never
  // overwrite an explicitly configured free-delivery offer.
  let effectiveDeliveryFee = data.delivery_fee;
  try {
    const source = data.source_url ? new URL(data.source_url) : null;
    const match = source?.pathname.match(/^\/landing\/([^/]+)\/?$/);
    if (match) {
      const slug = decodeURIComponent(match[1]);
      const { data: landing } = await supabaseAdmin
        .from("landing_pages")
        .select("main_delivery_fee,delivery_inside,addons")
        .eq("slug", slug)
        .eq("is_published", true)
        .maybeSingle();
      if (landing) {
        const addons = Array.isArray(landing.addons) ? landing.addons as LandingAddon[] : [];
        const requested = data.items[0];
        const addon = requested
          ? addons.find((item) => item.product_id === requested.id || item.name === requested.name)
          : undefined;
        effectiveDeliveryFee = addon
          ? Number(addon.delivery_fee ?? landing.main_delivery_fee ?? landing.delivery_inside ?? 70)
          : Number(landing.main_delivery_fee ?? landing.delivery_inside ?? 70);
      }
    }
  } catch {
    // Keep the submitted fee if the landing configuration cannot be resolved.
  }

  // Checkout runs through the server, so use the server/admin client for both
  // RPCs. This avoids the browser client's RLS/session state from turning a
  // valid checkout submission into a failed server action/navigation.
  // Mobile carriers frequently share one public IP between many unrelated
  // customers. Blocking checkout by phone keeps the fraud block precise and
  // prevents one customer's IP from locking out innocent visitors.
  await assertCustomerNotBlocked(customerPhone, deviceId);

  // Home NUTRIMIX is an independent, settings-backed order line. Never trust
  // the browser's name or price, and never resolve it through public.products.
  const HOME_NUTRIMIX_ITEM_ID = "home-nutrimix-popup";
  const requestedHomeNutrimix = data.items.filter((item) => item.id === HOME_NUTRIMIX_ITEM_ID);
  let orderItems = data.items;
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

  // Apply the current editor price to the 48-seed item even when NUTRIMIX
  // or another line is present in the same checkout. Other pages are untouched.
  orderItems = await resolveSeedcombo48Items(orderItems, data.source_url);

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
  const marketingSource = await saveOrderMarketingSource(orderId, data.marketing_source, data.source_url);
  const total = orderItems.reduce((sum, item) => sum + item.price * item.quantity, 0) + effectiveDeliveryFee;
  try {
    const userAgent = getRequestHeader("user-agent") ?? null;
    if (marketingSource === "facebook_ads") await sendPurchaseEvent({ orderId, value: total, currency: "BDT", phone: customerPhone, name: data.customer_name, city: data.district ?? data.thana ?? null, country: "bd", contents: orderItems.map((i) => ({ id: i.id, quantity: i.quantity, price: i.price })), clientIp, userAgent, fbp: data.fbp ?? null, fbc: data.fbc ?? null, eventSourceUrl: data.source_url ?? null } as never);
    if (marketingSource === "tiktok_ads") {
      await sendTikTokPurchase({ orderId, value: total, phone: customerPhone, contents: orderItems.map((i) => ({ id: i.id, quantity: i.quantity, price: i.price })), clientIp, userAgent, eventSourceUrl: data.source_url ?? null, ttclid: getCookie("_ttclid") ?? null, ttp: getCookie("_ttp") ?? null });
    }
  } catch (e) { logger.error("[placeOrder] CAPI dispatch failed:", e); }

  return { id: orderId, marketing_source: marketingSource };
});

export const placeLandingOrder = createServerFn({ method: "POST" }).inputValidator((input) => LandingOrderInputSchema.parse(input)).handler(async ({ data }) => {
  const customerPhone = data.customer_phone;
  const clientIp = getRequestIP({ xForwardedFor: true }) ?? null;
  const deviceId = getOrderDeviceId();
  await assertCustomerNotBlocked(customerPhone, deviceId);

  const { data: page, error: pageError } = await supabaseAdmin
    .from("landing_pages")
    .select("product_id,sale_price,regular_price,main_delivery_fee,addons")
    .eq("slug", data.landing_slug)
    .eq("is_published", true)
    .maybeSingle();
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
  const { data: intentId, error: intentError } = await supabaseAdmin.rpc("create_landing_checkout_intent" as never, {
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
  } as never);
  if (intentError || !intentId || typeof intentId !== "string") {
    const rpcMessage = intentError?.message ?? "";
    if (/blocked/i.test(rpcMessage)) throw new Error(`${BLOCKED_ORDER_CODE}: ${BLOCKED_ORDER_MESSAGE}`);
    throw new Error(rpcMessage || "Checkout intent create failed");
  }
  // This direct landing-order path also persists the original landing URL so
  // the database finalizer can classify Meta/TikTok even if client state is lost.
  await saveLandingIntentTracking({
    intentId,
    fbp: data.fbp,
    fbc: data.fbc,
    userAgent: getRequestHeader("user-agent") ?? null,
    sourceUrl: data.source_url,
    marketingSource: data.marketing_source,
  });

  const { data: orderId, error: orderError } = await supabaseAdmin.rpc("finalize_landing_checkout_intent" as never, {
    p_intent_id: intentId,
    p_include_nutrimix: false,
  } as never);
  if (orderError) {
    const rpcMessage = orderError.message ?? "";
    if (/blocked/i.test(rpcMessage)) throw new Error(`${BLOCKED_ORDER_CODE}: ${BLOCKED_ORDER_MESSAGE}`);
    throw new Error(rpcMessage || "Order create failed");
  }
  if (!orderId || typeof orderId !== "string") throw new Error("Order create failed");
  const marketingSource = await saveOrderMarketingSource(orderId, data.marketing_source, data.source_url);
  const subtotal = offer.price * requested.quantity;
  try {
    const userAgent = getRequestHeader("user-agent") ?? null;
    const purchasePayload = { orderId, value: subtotal + offer.deliveryFee, currency: "BDT", phone: customerPhone, name: data.customer_name, city: (data as any).district ?? (data as any).thana ?? null, country: "bd", contents: items.map((item) => ({ id: item.id, quantity: item.quantity, price: item.price })), clientIp, userAgent, fbp: data.fbp ?? null, fbc: data.fbc ?? null, eventSourceUrl: data.source_url ?? null } as never;
    if (marketingSource === "facebook_ads") {
      if (data.landing_slug === "methi-mix") {
        const metaResult = await sendMethiMixPurchaseEvent(purchasePayload);
        if (!metaResult.ok) logger.error("[placeLandingOrder] Methi Mix Meta Purchase was not accepted or queued", { orderId });
      } else {
        await sendPurchaseEvent(purchasePayload);
      }
    }
    if (marketingSource === "tiktok_ads") {
      await sendTikTokPurchase({ orderId, value: subtotal + offer.deliveryFee, phone: customerPhone, contents: items.map((item) => ({ id: item.id, quantity: item.quantity, price: item.price })), clientIp, userAgent, eventSourceUrl: data.source_url ?? null, ttclid: getCookie("_ttclid") ?? null, ttp: getCookie("_ttp") ?? null });
    }
  } catch (e) { logger.error("[placeLandingOrder] CAPI dispatch failed:", e); }

  return { id: orderId, marketing_source: marketingSource };
});