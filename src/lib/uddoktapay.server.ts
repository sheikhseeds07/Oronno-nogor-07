import { supabaseAdmin } from "@/lib/personal-supabase/client.server";

export type UddoktaConfig = { enabled: boolean; baseUrl: string; apiKey: string; advanceAmount: number };

export async function getUddoktaConfig(): Promise<UddoktaConfig> {
  const { data } = await supabaseAdmin.from("integrations").select("is_active,config").eq("name", "uddoktapay").maybeSingle();
  const cfg = ((data?.config ?? {}) as Record<string, unknown>);
  const amount = Number(cfg.advance_amount ?? 50);
  return {
    enabled: data?.is_active === true && Boolean(String(cfg.api_key ?? "").trim()),
    baseUrl: String(cfg.base_url ?? "https://sheikhseeds.paymently.io/api").replace(/\/+$/, ""),
    apiKey: String(cfg.api_key ?? "").trim(),
    advanceAmount: Number.isFinite(amount) && amount > 0 ? amount : 50,
  };
}

async function uddoktaPost(path: string, body: Record<string, unknown>) {
  const cfg = await getUddoktaConfig();
  if (!cfg.enabled) throw new Error("অগ্রিম পেমেন্ট এখনো চালু হয়নি");
  const res = await fetch(`${cfg.baseUrl}/${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json", "RT-UDDOKTAPAY-API-KEY": cfg.apiKey },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
  const json = await res.json().catch(() => null) as Record<string, unknown> | null;
  if (!res.ok || !json) throw new Error(`UddoktaPay HTTP ${res.status}`);
  return { cfg, json };
}

export async function createUddoktaCharge(input: {
  paymentId: string; name: string; email?: string | null; phone: string; amount: number; origin: string;
}) {
  const { json } = await uddoktaPost("checkout-v2", {
    full_name: input.name || "Customer",
    email: input.email || `${input.phone}@sheikhseeds.com`,
    amount: String(input.amount),
    metadata: { payment_id: input.paymentId, phone: input.phone },
    redirect_url: `${input.origin}/api/public/payment-return`,
    return_type: "GET",
    cancel_url: `${input.origin}/api/public/payment-return?cancelled=1&payment_id=${input.paymentId}`,
    webhook_url: `${input.origin}/api/public/payment-webhook`,
  });
  const url = String(json.payment_url ?? json.url ?? "");
  if (!url) throw new Error(String(json.message ?? "Payment link তৈরি হয়নি"));
  return url;
}

export async function verifyUddoktaPayment(invoiceId: string) {
  const { json } = await uddoktaPost("verify-payment", { invoice_id: invoiceId });
  return json;
}

export async function refundUddoktaPayment(invoiceId: string, amount: number) {
  const { json } = await uddoktaPost("refund-payment", { invoice_id: invoiceId, amount: String(amount) });
  return json;
}
