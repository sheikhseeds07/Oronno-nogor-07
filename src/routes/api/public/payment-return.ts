import { createFileRoute } from "@tanstack/react-router";
import { finalizeAdvancePayment } from "@/lib/advance-payment.server";
import { supabaseAdmin } from "@/lib/personal-supabase/client.server";

async function handle(request: Request) {
  const url = new URL(request.url);
  let invoiceId = url.searchParams.get("invoice_id") ?? "";
  if (!invoiceId && request.method === "POST") {
    const form = await request.formData().catch(() => null);
    invoiceId = String(form?.get("invoice_id") ?? "");
  }
  if (url.searchParams.get("cancelled") === "1") {
    const paymentId = url.searchParams.get("payment_id") ?? "";
    if (paymentId) {
      await (supabaseAdmin as any).from("advance_payments")
        .update({ status: "cancelled", updated_at: new Date().toISOString() })
        .eq("id", paymentId).eq("status", "pending");
    }
    return Response.redirect(`${url.origin}/checkout?payment=cancelled`, 302);
  }
  if (!invoiceId) return Response.redirect(`${url.origin}/checkout?payment=failed`, 302);
  try {
    const result = await finalizeAdvancePayment(invoiceId);
    if (result.orderId) return Response.redirect(`${url.origin}/order/${result.orderId}`, 302);
  } catch { /* fall through to failed */ }
  return Response.redirect(`${url.origin}/checkout?payment=failed`, 302);
}

export const Route = createFileRoute("/api/public/payment-return")({
  server: { handlers: { GET: ({ request }) => handle(request), POST: ({ request }) => handle(request) } },
});
