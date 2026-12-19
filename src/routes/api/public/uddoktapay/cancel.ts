import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/lib/personal-supabase/client.server";
import { logger } from "@/lib/logger";

export const Route = createFileRoute("/api/public/uddoktapay/cancel")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const url = new URL(request.url);
        const intentId = String(url.searchParams.get("intent_id") ?? "");
        if (/^[0-9a-f-]{36}$/i.test(intentId)) {
          const { data, error } = await supabaseAdmin.from("landing_checkout_intents")
            .select("source_url,payment_status,final_order_id").eq("id", intentId).maybeSingle();
          if (!error && data && !data.final_order_id && data.payment_status === "pending") {
            const updated = await supabaseAdmin.from("landing_checkout_intents")
              .update({ payment_status: "cancelled", state: "cancelled" })
              .eq("id", intentId).eq("payment_status", "pending").is("final_order_id", null);
            if (updated.error) logger.error("[uddoktapay] cancel state update failed", updated.error);
          }
          try {
            const source = data?.source_url ? new URL(data.source_url) : null;
            if (source && ["sheikhseeds.com", "www.sheikhseeds.com", "oronnonogor.com", "www.oronnonogor.com"].includes(source.hostname.toLowerCase())) {
              source.searchParams.set("payment", "cancelled");
              return Response.redirect(source, 303);
            }
          } catch (error) { logger.warn("[uddoktapay] invalid return URL", error); }
        }
        return Response.redirect(new URL("/", url.origin), 303);
      },
    },
  },
});
