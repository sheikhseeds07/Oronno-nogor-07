import { logger } from "@/lib/logger";
// Facebook Messenger + Page comment webhook.
// GET verification uses a dedicated Worker secret; POST uses Meta's app signature.
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/public/fb-webhook")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const url = new URL(request.url);
        const mode = url.searchParams.get("hub.mode");
        const token = url.searchParams.get("hub.verify_token");
        const challenge = url.searchParams.get("hub.challenge") ?? "";
        // The public Supabase publishable key cannot read the admin-only integrations row under RLS.
        // Read the actual Cloudflare Worker binding exposed by src/server.ts.
        // process.env is not guaranteed to contain Worker secrets in this Nitro runtime.
        const workerEnv = (globalThis as typeof globalThis & {
          __ORONNO_CF_ENV?: { FB_WEBHOOK_VERIFY_TOKEN?: string };
        }).__ORONNO_CF_ENV;
        const expectedToken =
          workerEnv?.FB_WEBHOOK_VERIFY_TOKEN ?? process.env.FB_WEBHOOK_VERIFY_TOKEN;
        if (mode === "subscribe" && expectedToken && token === expectedToken && challenge) {
          return new Response(challenge, {
            status: 200,
            headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
          });
        }
        logger.error("[fb-webhook] verification rejected: Worker secret missing or token mismatch");
        return new Response("Forbidden", { status: 403 });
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
