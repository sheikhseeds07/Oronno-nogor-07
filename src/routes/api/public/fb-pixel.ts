import { createFileRoute } from "@tanstack/react-router";
import { getPublicPixelConfig } from "@/lib/facebook-capi.server";

export const Route = createFileRoute("/api/public/fb-pixel")({
  server: {
    handlers: {
      GET: async () => {
        const config = await getPublicPixelConfig();
        const enabled = config?.enabled === true && !!config.pixel_id;
        return Response.json(
          { pixel_id: enabled ? config.pixel_id : null, enabled },
          // Cache only a valid active Pixel config. A transient DB/config failure
          // must not disable the homepage Pixel for five minutes at the CDN.
          { headers: { "Cache-Control": enabled ? "public, max-age=300, s-maxage=300" : "no-store" } },
        );
      },
    },
  },
});
