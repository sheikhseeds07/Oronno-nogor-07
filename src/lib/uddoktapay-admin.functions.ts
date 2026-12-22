import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/lib/personal-supabase/auth-middleware";
import { supabaseAdmin } from "@/lib/personal-supabase/client.server";
import { assertCanManageOrders } from "@/lib/_admin-guard.server";
import { refundUddoktaPayment } from "@/lib/uddoktapay.server";

export const getAdvancePaymentStats = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertCanManageOrders(context.userId);
    const admin = supabaseAdmin as any;
    const since = new Date(Date.now() - 30 * 24 * 3600 * 1000).toISOString();
    const { data: payments } = await admin.from("advance_payments")
      .select("status,amount,payment_method,created_at").gte("created_at", since).limit(5000);
    const rows = (payments ?? []) as Array<{ status: string; amount: number; payment_method: string | null }>;
    const paid = rows.filter((r) => r.status === "paid");
    const { count: codOrders } = await admin.from("orders")
      .select("id", { count: "exact", head: true }).gte("created_at", since)
      .or("advance_payment_status.is.null,advance_payment_status.neq.paid");
    return {
      started: rows.length,
      paid: paid.length,
      failed: rows.filter((r) => r.status === "failed").length,
      cancelled: rows.filter((r) => r.status === "cancelled").length,
      pending: rows.filter((r) => r.status === "pending").length,
      refunded: rows.filter((r) => r.status === "refunded").length,
      collected: paid.reduce((sum, r) => sum + Number(r.amount || 0), 0),
      codOrders30d: codOrders ?? 0,
      advanceOrders30d: paid.length,
    };
  });

export const refundAdvancePayment = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(z.object({ invoice_id: z.string().min(1).max(200) }))
  .handler(async ({ data, context }) => {
    await assertCanManageOrders(context.userId);
    const admin = supabaseAdmin as any;
    const { data: payment } = await admin.from("advance_payments")
      .select("id,amount,status").eq("invoice_id", data.invoice_id).maybeSingle();
    if (!payment) throw new Error("Payment পাওয়া যায়নি");
    if (payment.status !== "paid") throw new Error("শুধু paid payment refund করা যাবে");
    await refundUddoktaPayment(data.invoice_id, Number(payment.amount));
    await admin.from("advance_payments").update({ status: "refunded", updated_at: new Date().toISOString() }).eq("id", payment.id);
    await admin.from("orders").update({ advance_payment_status: "refunded" }).eq("advance_invoice_id", data.invoice_id);
    return { ok: true };
  });
