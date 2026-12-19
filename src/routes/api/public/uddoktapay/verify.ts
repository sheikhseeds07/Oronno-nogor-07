import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/lib/personal-supabase/client.server";
import { LIVE_DATABASE_KEY, LIVE_DATABASE_URL } from "@/lib/personal-supabase/client";
import { logger } from "@/lib/logger";

type PaymentIntent = {
  id: string; state: string; final_order_id: string | null; source_url: string | null;
  payment_status: string; payment_invoice_id: string | null; payment_amount: number | string;
};

const cents = (value: unknown) => {
  const n = Number(value);
  return Number.isFinite(n) ? Math.round(n * 100) : NaN;
};

async function verifyInvoice(invoiceId: string, intentId: string) {
  const [{ data: intent, error: intentError }, { data: integration, error: integrationError }] = await Promise.all([
    supabaseAdmin.from("landing_checkout_intents")
      .select("id,state,final_order_id,source_url,payment_status,payment_invoice_id,payment_amount")
      .eq("id", intentId).maybeSingle(),
    supabaseAdmin.from("integrations").select("config,is_active").eq("name", "uddoktapay_payment").maybeSingle(),
  ]);
  if (intentError || !intent) throw new Error("পেমেন্ট সেশন পাওয়া যায়নি");
  if (integrationError || !integration?.is_active) throw new Error("পেমেন্ট যাচাই সেবা বর্তমানে বন্ধ");
  const row = intent as PaymentIntent;
  if (row.final_order_id) return { orderId: row.final_order_id, sourceUrl: row.source_url };
  if (row.payment_invoice_id !== invoiceId || !["pending", "paid"].includes(row.payment_status)) throw new Error("Invoice এই checkout-এর সঙ্গে মেলেনি");

  const config = (integration.config ?? {}) as Record<string, unknown>;
  const apiKey = String(config.api_key ?? "");
  const endpoint = String(config.verify_endpoint ?? "");
  let endpointUrl: URL;
  try { endpointUrl = new URL(endpoint); } catch { throw new Error("পেমেন্ট যাচাই URL সঠিক নয়"); }
  if (endpointUrl.protocol !== "https:" || !apiKey) throw new Error("পেমেন্ট যাচাই কনফিগারেশন অসম্পূর্ণ");

  const response = await fetch(endpointUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json", "RT-UDDOKTAPAY-API-KEY": apiKey },
    body: JSON.stringify({ invoice_id: invoiceId }),
    signal: AbortSignal.timeout(20000),
  });
  const result = await response.json().catch(() => ({})) as Record<string, unknown>;
  const metadata = (result.metadata ?? {}) as Record<string, unknown>;
  if (!response.ok || String(result.status ?? "").toUpperCase() !== "COMPLETED" ||
      String(result.invoice_id ?? "") !== invoiceId ||
      String(metadata.intent_id ?? "") !== intentId ||
      cents(result.amount) !== cents(row.payment_amount)) {
    logger.warn("[uddoktapay] invoice verification did not match", { status: response.status, invoiceId, intentId, providerStatus: result.status });
    throw new Error("পেমেন্ট সফলভাবে যাচাই করা যায়নি");
  }

  const paid = await supabaseAdmin.from("landing_checkout_intents").update({
    payment_status: "paid", payment_verified_at: new Date().toISOString(),
  }).eq("id", intentId).eq("payment_invoice_id", invoiceId).in("payment_status", ["pending", "paid"])
    .is("final_order_id", null).select("id,source_url").maybeSingle();
  if (paid.error || !paid.data) {
    const { data: latest } = await supabaseAdmin.from("landing_checkout_intents").select("final_order_id,source_url").eq("id", intentId).maybeSingle();
    if (latest?.final_order_id) return { orderId: latest.final_order_id, sourceUrl: latest.source_url as string | null };
    throw new Error("পেমেন্টের যাচাইকৃত অবস্থা সংরক্ষণ করা যায়নি");
  }

  const includeNutrimix = metadata.include_nutrimix === true || metadata.include_nutrimix === "true";
  const source = String(row.source_url ?? "");
  const sourcePath = (() => { try { return new URL(source).pathname.replace(/\/+$/, "") || "/"; } catch { return ""; } })();
  const isHomeCheckout = sourcePath === "/checkout";
  const { data: orderId, error: finalizeError } = await supabaseAdmin.rpc(
    isHomeCheckout ? "finalize_home_checkout_intent" : "finalize_landing_checkout_intent",
    { p_intent_id: intentId, p_include_nutrimix: includeNutrimix } as never,
  );
  if (finalizeError || typeof orderId !== "string") {
    logger.error("[uddoktapay] verified payment but order finalization failed", finalizeError);
    throw new Error("পেমেন্ট সফল হয়েছে, কিন্তু অর্ডার তৈরি সম্পন্ন হয়নি। সাপোর্টে যোগাযোগ করুন।");
  }

  const secret = process.env["LANDING_PURCHASE_DISPATCH_SECRET"]?.trim() ?? "";
  if (secret) {
    try {
      const dispatch = await fetch(`${LIVE_DATABASE_URL}/functions/v1/landing-purchase-dispatch`, {
        method: "POST",
        headers: { apikey: LIVE_DATABASE_KEY, "Content-Type": "application/json", "x-landing-dispatch-secret": secret },
        body: JSON.stringify({ intent_id: intentId, order_id: orderId }),
        signal: AbortSignal.timeout(8000),
      });
      const dispatched = await dispatch.json().catch(() => null) as { ok?: boolean; dispatched?: boolean } | null;
      if (!dispatch.ok || dispatched?.ok !== true || dispatched.dispatched !== true) logger.error("[uddoktapay] Purchase dispatch did not confirm", dispatched);
    } catch (error) { logger.error("[uddoktapay] Purchase dispatch request failed", error); }
  } else {
    logger.error("[uddoktapay] LANDING_PURCHASE_DISPATCH_SECRET is not configured");
  }
  return { orderId, sourceUrl: row.source_url };
}

export const Route = createFileRoute("/api/public/uddoktapay/verify")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        try {
          const url = new URL(request.url);
          const intentId = String(url.searchParams.get("intent_id") ?? "");
          const invoiceId = String(url.searchParams.get("invoice_id") ?? "");
          if (!/^[0-9a-f-]{36}$/i.test(intentId) || !invoiceId || invoiceId.length > 200) {
            return Response.json({ ok: false, message: "পেমেন্ট রেফারেন্স সঠিক নয়" }, { status: 400 });
          }
          const result = await verifyInvoice(invoiceId, intentId);
          const destination = new URL(`/order/${encodeURIComponent(result.orderId)}`, new URL(request.url).origin);
          return Response.redirect(destination, 303);
        } catch (error) {
          logger.error("[uddoktapay] return verification failed", error);
          const fallback = new URL("/", new URL(request.url).origin);
          fallback.searchParams.set("payment", "verification_failed");
          return Response.redirect(fallback, 303);
        }
      },
      POST: async ({ request }) => {
        try {
          const body = await request.json().catch(() => ({}));
          let intentId = String(body?.intent_id ?? body?.metadata?.intent_id ?? "");
          const invoiceId = String(body?.invoice_id ?? "");
          if (!invoiceId || invoiceId.length > 200) return Response.json({ ok: false }, { status: 400 });
          if (!/^[0-9a-f-]{36}$/i.test(intentId)) {
            const { data: matched } = await supabaseAdmin.from("landing_checkout_intents").select("id").eq("payment_invoice_id", invoiceId).maybeSingle();
            intentId = String(matched?.id ?? "");
          }
          if (!/^[0-9a-f-]{36}$/i.test(intentId)) return Response.json({ ok: false }, { status: 404 });
          const result = await verifyInvoice(invoiceId, intentId);
          return Response.json({ ok: true, order_id: result.orderId });
        } catch (error) {
          logger.error("[uddoktapay] webhook verification failed", error);
          return Response.json({ ok: false }, { status: 400 });
        }
      },
    },
  },
});
