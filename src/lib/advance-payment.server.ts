import { supabaseAdmin } from "@/lib/personal-supabase/client.server";
import { createUddoktaCharge, getUddoktaConfig, verifyUddoktaPayment } from "@/lib/uddoktapay.server";
import { logger } from "@/lib/logger";

export async function startAdvancePayment(input: {
  intentId: string; includeNutrimix: boolean; homeCheckout: boolean;
  name: string; phone: string; email?: string | null; totalAmount?: number | null;
  courierHistory?: unknown; origin: string; requiredAdvance?: boolean;
}) {
  const cfg = await getUddoktaConfig();
  if (!cfg.enabled) throw new Error("অগ্রিম পেমেন্ট এখনো চালু হয়নি");
  // Bad courier history: only the fixed advance (50). Normal customer who
  // voluntarily selects bKash/Nagad pays the full order total.
  const chargeAmount = input.requiredAdvance ? cfg.advanceAmount : Number(input.totalAmount ?? cfg.advanceAmount);
  const admin = supabaseAdmin as any;
  const { data: row, error } = await admin.from("advance_payments").insert({
    intent_id: input.intentId, include_nutrimix: input.includeNutrimix, home_checkout: input.homeCheckout,
    customer_name: input.name, customer_phone: input.phone, customer_email: input.email ?? null,
    amount: chargeAmount, total_amount: input.totalAmount ?? null,
    courier_history: input.courierHistory ?? null, status: "pending",
  }).select("id").single();
  if (error || !row?.id) throw new Error(error?.message || "Payment record তৈরি হয়নি");
  const paymentUrl = await createUddoktaCharge({
    paymentId: row.id, name: input.name, email: input.email, phone: input.phone,
    amount: chargeAmount, origin: input.origin,
  });
  return { payment_url: paymentUrl, advance_amount: chargeAmount };
}

// Verify with UddoktaPay, then finalize the stored checkout intent exactly once.
// Safe to call from both the return redirect and the webhook.
export async function finalizeAdvancePayment(invoiceId: string): Promise<{ orderId: string | null; status: string }> {
  const admin = supabaseAdmin as any;
  const verified = await verifyUddoktaPayment(invoiceId);
  const status = String(verified.status ?? "").toUpperCase();
  const metadata = (verified.metadata ?? {}) as Record<string, unknown>;
  const paymentId = String(metadata.payment_id ?? "");
  if (!paymentId) return { orderId: null, status: "unknown_payment" };
  const { data: payment } = await admin.from("advance_payments").select("*").eq("id", paymentId).maybeSingle();
  if (!payment) return { orderId: null, status: "unknown_payment" };
  if (payment.order_id) return { orderId: payment.order_id, status: "already_finalized" };
  if (status !== "COMPLETED") {
    await admin.from("advance_payments").update({
      status: status === "PENDING" ? "pending" : "failed", invoice_id: invoiceId,
      updated_at: new Date().toISOString(),
    }).eq("id", paymentId);
    return { orderId: null, status: status.toLowerCase() || "failed" };
  }
  const paidAmount = Number(verified.amount ?? 0);
  if (Math.abs(paidAmount - Number(payment.amount)) > 0.01) {
    logger.error("[advancePayment] amount mismatch", { paymentId, paidAmount, expected: payment.amount });
    return { orderId: null, status: "amount_mismatch" };
  }
  // Claim the payment so duplicate webhook/redirect cannot finalize twice.
  const { data: claimed } = await admin.from("advance_payments")
    .update({ status: "paid", invoice_id: invoiceId, transaction_id: String(verified.transaction_id ?? "") || null,
      payment_method: String(verified.payment_method ?? "") || null, paid_at: new Date().toISOString(),
      updated_at: new Date().toISOString() })
    .eq("id", paymentId).is("order_id", null).neq("status", "paid").select("id").maybeSingle();
  if (!claimed) {
    const { data: again } = await admin.from("advance_payments").select("order_id").eq("id", paymentId).maybeSingle();
    return { orderId: again?.order_id ?? null, status: "already_finalized" };
  }
  const { data: result, error } = await supabaseAdmin.rpc("finalize_checkout_intent_fast" as never, {
    p_intent_id: payment.intent_id, p_include_nutrimix: payment.include_nutrimix,
    p_home_checkout: payment.home_checkout, p_emit_purchase: true,
  } as never);
  const order = result as { id?: string } | null;
  if (error || !order?.id) {
    logger.error("[advancePayment] finalize failed after payment", { paymentId, error: error?.message });
    return { orderId: null, status: "paid_finalize_failed" };
  }
  await admin.from("advance_payments").update({ order_id: order.id, updated_at: new Date().toISOString() }).eq("id", paymentId);
  await admin.from("orders").update({
    payment_method: String(verified.payment_method ?? "advance").toLowerCase(),
    advance_amount: Number(payment.amount), advance_payment_status: "paid",
    advance_invoice_id: invoiceId, advance_transaction_id: String(verified.transaction_id ?? "") || null,
    courier_history: payment.courier_history ?? null,
  }).eq("id", order.id);
  return { orderId: order.id, status: "completed" };
}
