import { logger } from "@/lib/logger";
// Facebook Messenger + Page comment webhook.
// Public route: Meta calls it. Security = verify_token (GET) + X-Hub-Signature-256 (POST).
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/public/fb-webhook")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const url = new URL(request.url);
        const mode = url.searchParams.get("hub.mode");
        const token = url.searchParams.get("hub.verify_token");
        const challenge = url.searchParams.get("hub.challenge") ?? "";
        try {
          // Webhook verification must not depend on Page connection state,
          // AI enablement, App credentials, or the fb-page config cache.
          const { supabaseAdmin } = await import("@/lib/personal-supabase/client.server");
          const { data, error } = await supabaseAdmin
            .from("integrations")
            .select("config")
            .eq("name", "facebook_page")
            .maybeSingle();
          if (error) {
            logger.error("[fb-webhook] verify config lookup failed:", error.message);
            return new Response("Verification configuration unavailable", { status: 503 });
          }
          const config = (data?.config ?? {}) as { verify_token?: string };
          if (mode === "subscribe" && config.verify_token && token === config.verify_token && challenge) {
            return new Response(challenge, {
              status: 200,
              headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
            });
          }
          return new Response("Forbidden", { status: 403 });
        } catch (err) {
          logger.error("[fb-webhook] verify handler failed:", err);
          return new Response("Verification failed", { status: 500 });
        }
      },

      POST: async ({ request }) => {
        const raw = await request.text();
        const [{ loadFbPageConfig, verifyFbSignature }, { handleFbWebhookPayload }] = await Promise.all([
          import("@/lib/fb-page.server"),
          import("@/lib/fb-inbox.server"),
        ]);

        const cfg = await loadFbPageConfig();
        if (!cfg) return new Response("EVENT_RECEIVED", { status: 200 });

        if (!verifyFbSignature(raw, request.headers.get("x-hub-signature-256"), cfg.app_secret)) {
          return new Response("Invalid signature", { status: 401 });
        }

        try {
          await handleFbWebhookPayload(cfg, JSON.parse(raw));
        } catch (err) {
          logger.error("[fb-webhook] handler failed", err);
          return new Response("Processing failed", { status: 500 });
        }
        return new Response("EVENT_RECEIVED", { status: 200 });
      },
    },
  },
});
