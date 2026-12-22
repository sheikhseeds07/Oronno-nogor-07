import { createFileRoute } from "@tanstack/react-router";
import { finalizeAdvancePayment } from "@/lib/advance-payment.server";
import { getUddoktaConfig } from "@/lib/uddoktapay.server";

export const Route = createFileRoute("/api/public/payment-webhook")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const cfg = await getUddoktaConfig();
        const key = request.headers.get("rt-uddoktapay-api-key") ?? "";
        if (!cfg.enabled || key !== cfg.apiKey) return Response.json({ ok: false }, { status: 401 });
        const body = await request.json().catch(() => null) as Record<string, unknown> | null;
        const invoiceId = String(body?.invoice_id ?? "");
        if (!invoiceId) return Response.json({ ok: false }, { status: 400 });
        // Never trust the webhook body: finalize re-verifies with UddoktaPay.
        const result = await finalizeAdvancePayment(invoiceId);
        return Response.json({ ok: true, status: result.status });
      },
    },
  },
});
