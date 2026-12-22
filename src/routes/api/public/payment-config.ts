import { createFileRoute } from "@tanstack/react-router";
import { getUddoktaConfig } from "@/lib/uddoktapay.server";
import { evaluateCourierRisk } from "@/lib/courier-risk.server";

export const Route = createFileRoute("/api/public/payment-config")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const cfg = await getUddoktaConfig();
        const phone = (new URL(request.url).searchParams.get("phone") ?? "").replace(/\D/g, "");
        let advanceOnly = false;
        if (cfg.enabled && /^01[3-9][0-9]{8}$/.test(phone)) {
          advanceOnly = (await evaluateCourierRisk(phone)).risk;
        }
        return Response.json(
          { enabled: cfg.enabled, advance_amount: cfg.advanceAmount, advance_only: advanceOnly },
          { headers: { "Cache-Control": "no-store" } },
        );
      },
    },
  },
});
