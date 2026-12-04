import { createHmac } from "node:crypto";
import { supabaseAdmin } from "@/lib/personal-supabase/client.server";

const PRESSWAYY_WEBHOOK_URL = "https://app.presswayy.com/api/store/webhooks";

function splitConnectionKey(key: string) {
  const dot = key.indexOf(".");
  if (dot <= 0 || dot === key.length - 1) throw new Error("Invalid Presswayy connection key");
  return { id: key.slice(0, dot), secret: key.slice(dot + 1) };
}

/** Pushes the local order back to Presswayy so it can mark the AI-chat order completed. */
export async function pushPresswayyCompletedOrder(order: {
  id: string;
  invoice_no: string | null;
  customer_name: string;
  customer_phone: string;
  customer_address: string | null;
  subtotal: number;
  delivery_fee: number;
  total: number;
  items: Array<{ product_id: string; product_name: string; quantity: number; price: number; sku?: string | null }>;
}) {
  const { data: integration } = await supabaseAdmin
    .from("integrations")
    .select("config,is_active")
    .eq("name", "presswayy_store")
    .maybeSingle();
  const config = (integration?.config ?? {}) as { connection_key?: string };
  if (!integration?.is_active || !config.connection_key) throw new Error("Presswayy integration is inactive");

  const { id, secret } = splitConnectionKey(config.connection_key);
  const payload = {
    order: {
      id: order.id,
      number: order.invoice_no ?? order.id,
      status: "completed",
      currency: "BDT",
      total: String(order.total),
      shipping_total: String(order.delivery_fee),
      billing: {
        first_name: order.customer_name,
        last_name: "",
        phone: order.customer_phone,
        address_1: order.customer_address ?? "",
      },
      line_items: order.items.map((item) => ({
        product_id: item.product_id,
        name: item.product_name,
        quantity: item.quantity,
        total: String(item.price * item.quantity),
        sku: item.sku ?? "",
      })),
      created_via: "presswayy-ai",
      tags: ["presswayy_ai=yes"],
    },
  };
  const body = JSON.stringify(payload);
  const signature = createHmac("sha256", secret).update(body).digest("base64");
  const response = await fetch(PRESSWAYY_WEBHOOK_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Presswayy-Key": id,
      "X-Presswayy-Signature": signature,
      "X-Presswayy-Topic": "order.upsert",
    },
    body,
    signal: AbortSignal.timeout(12_000),
  });
  const responseText = await response.text();
  let parsed: any = null;
  try { parsed = responseText ? JSON.parse(responseText) : null; } catch { /* plain text response */ }
  if (!response.ok || parsed?.success === false || parsed?.ok === false || parsed?.error) {
    throw new Error(`Presswayy order.upsert failed (${response.status}): ${String(parsed?.message ?? parsed?.error ?? responseText).slice(0, 300)}`);
  }
  return { ok: true };
}
