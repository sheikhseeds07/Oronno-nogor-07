import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/lib/personal-supabase/client.server";
import { logger } from "@/lib/logger";

type IntentRow = {
  id: string;
  state: string;
  final_order_id: string | null;
  expires_at: string;
  customer_name: string;
  customer_phone: string;
  delivery_fee: number | string;
  seed_items: Array<{ id?: string; name?: string; price?: number | string; quantity?: number }>;
  nutrimix_item: { id?: string; name?: string; price?: number | string; quantity?: number } | null;
  payment_method: string;
  payment_status: string;
  payment_invoice_id: string | null;
};

const money = (value: unknown) => {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) throw new Error("অর্ডারের মূল্য যাচাই করা যায়নি");
  return n;
};

export const Route = createFileRoute("/api/public/uddoktapay/create")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        let intentId = "";
        try {
          const body = await request.json();
          intentId = String(body?.intent_id ?? "");
          const includeNutrimix = body?.include_nutrimix === true;
          if (!/^[0-9a-f-]{36}$/i.test(intentId)) return Response.json({ ok: false, message: "Checkout session সঠিক নয়" }, { status: 400 });

          const origin = new URL(request.url).origin;
          const host = new URL(origin).hostname.toLowerCase();
          if (![ "sheikhseeds.com", "www.sheikhseeds.com", "oronnonogor.com", "www.oronnonogor.com" ].includes(host)) {
            return Response.json({ ok: false, message: "এই ডোমেইনে পেমেন্ট অনুমোদিত নয়" }, { status: 403 });
          }

          const [{ data: intent, error: intentError }, { data: integration, error: integrationError }] = await Promise.all([
            supabaseAdmin.from("landing_checkout_intents")
              .select("id,state,final_order_id,expires_at,customer_name,customer_phone,delivery_fee,seed_items,nutrimix_item,payment_method,payment_status,payment_invoice_id")
              .eq("id", intentId).maybeSingle(),
            supabaseAdmin.from("integrations").select("config,is_active").eq("name", "uddoktapay_payment").maybeSingle(),
          ]);
          if (intentError || !intent) return Response.json({ ok: false, message: "Checkout session পাওয়া যায়নি" }, { status: 404 });
          if (integrationError || !integration?.is_active) return Response.json({ ok: false, message: "অনলাইন পেমেন্ট বর্তমানে চালু নেই" }, { status: 503 });

          const row = intent as IntentRow;
          if (row.final_order_id || row.state !== "pending" || new Date(row.expires_at).getTime() <= Date.now()) {
            return Response.json({ ok: false, message: "Checkout session-এর মেয়াদ শেষ হয়েছে" }, { status: 409 });
          }
          if (row.payment_status === "paid" || row.payment_invoice_id) {
            return Response.json({ ok: false, message: "এই checkout-এর পেমেন্ট ইতিমধ্যে শুরু হয়েছে" }, { status: 409 });
          }
          const config = (integration.config ?? {}) as Record<string, unknown>;
          const apiKey = String(config.api_key ?? "");
          const endpoint = String(config.checkout_v2_endpoint ?? "");
          let endpointUrl: URL;
          try { endpointUrl = new URL(endpoint); } catch { throw new Error("UddoktaPay Checkout V2 URL সঠিক নয়"); }
          if (endpointUrl.protocol !== "https:" || !apiKey) throw new Error("UddoktaPay API configuration অসম্পূর্ণ");

          const items = [...(Array.isArray(row.seed_items) ? row.seed_items : [])];
          if (includeNutrimix && row.nutrimix_item) items.push(row.nutrimix_item);
          const subtotal = items.reduce((sum, item) => sum + money(item.price) * Math.max(1, Math.min(1000, Number(item.quantity) || 1)), 0);
          const amount = Number((subtotal + money(row.delivery_fee)).toFixed(2));
          if (!Number.isFinite(amount) || amount <= 0) throw new Error("পেমেন্টের পরিমাণ সঠিক নয়");

          const claim = await supabaseAdmin.from("landing_checkout_intents").update({
            payment_method: "uddoktapay", payment_status: "pending", payment_amount: amount, state: "payment_pending",
          }).eq("id", intentId).eq("state", "pending").is("payment_invoice_id", null).select("id").maybeSingle();
          if (claim.error || !claim.data) return Response.json({ ok: false, message: "পেমেন্ট সেশন ইতিমধ্যে ব্যবহৃত হয়েছে" }, { status: 409 });

          const redirectUrl = new URL("/api/public/uddoktapay/verify", origin);
          redirectUrl.searchParams.set("intent_id", intentId);
          const cancelUrl = new URL("/api/public/uddoktapay/cancel", origin);
          cancelUrl.searchParams.set("intent_id", intentId);

          let providerResponse: Response;
          try {
            providerResponse = await fetch(endpointUrl, {
              method: "POST",
              headers: { "Content-Type": "application/json", Accept: "application/json", "RT-UDDOKTAPAY-API-KEY": apiKey },
              body: JSON.stringify({
                full_name: row.customer_name,
                email: "orders@sheikhseeds.com",
                amount: amount.toFixed(2),
                metadata: { intent_id: intentId, checkout: "sheikh-seeds", include_nutrimix: includeNutrimix },
                redirect_url: redirectUrl.toString(),
                return_type: "GET",
                cancel_url: cancelUrl.toString(),
                webhook_url: new URL("/api/public/uddoktapay/webhook", origin).toString(),
              }),
              signal: AbortSignal.timeout(20000),
            });
          } catch (error) {
            await supabaseAdmin.from("landing_checkout_intents").update({ payment_status: "failed", state: "cancelled" }).eq("id", intentId).eq("payment_status", "pending");
            throw error;
          }
          const payload = await providerResponse.json().catch(() => ({})) as Record<string, unknown>;
          const invoiceId = String(payload.invoice_id ?? payload.invoiceId ?? "");
          const paymentUrl = String(payload.payment_url ?? payload.checkout_url ?? payload.url ?? "");
          if (!providerResponse.ok || !invoiceId || !/^https:\/\//i.test(paymentUrl)) {
            await supabaseAdmin.from("landing_checkout_intents").update({ payment_status: "failed", state: "cancelled" }).eq("id", intentId).eq("payment_status", "pending");
            logger.error("[uddoktapay] checkout create rejected", { status: providerResponse.status, response: payload });
            return Response.json({ ok: false, message: "পেমেন্ট লিংক তৈরি করা যায়নি" }, { status: 502 });
          }
          const saved = await supabaseAdmin.from("landing_checkout_intents").update({ payment_invoice_id: invoiceId })
            .eq("id", intentId).eq("payment_status", "pending").is("payment_invoice_id", null).select("id").maybeSingle();
          if (saved.error || !saved.data) {
            logger.error("[uddoktapay] invoice persistence failed", saved.error);
            return Response.json({ ok: false, message: "পেমেন্ট সেশন সংরক্ষণ করা যায়নি" }, { status: 500 });
          }
          return Response.json({ ok: true, checkout_url: paymentUrl, invoice_id: invoiceId });
        } catch (error) {
          logger.error("[uddoktapay] checkout creation failed", error);
          return Response.json({ ok: false, message: "পেমেন্ট শুরু করা যায়নি" }, { status: 500 });
        }
      },
    },
  },
});
