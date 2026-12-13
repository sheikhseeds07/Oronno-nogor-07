import { createClient } from "@supabase/supabase-js";
import { createFileRoute } from "@tanstack/react-router";
import { getCloudflarePrivateR2Bucket } from "@/lib/cloudflare-r2.server";
import { LIVE_DATABASE_KEY, LIVE_DATABASE_URL } from "@/lib/personal-supabase/client";
import type { Database } from "@/lib/personal-supabase/db.types";
import { safeMediaKey } from "@/lib/r2-media";
import { allowRequest } from "@/lib/rate-limit";

type R2ObjectLike = {
  body: ReadableStream<Uint8Array>;
  writeHttpMetadata?: (headers: Headers) => void;
};
type R2BucketLike = { get(key: string): Promise<R2ObjectLike | null> };

const ALLOWED_CONTENT_TYPES = new Set([
  "image/jpeg", "image/png", "image/webp", "image/gif",
  "video/mp4", "video/webm", "video/quicktime", "video/x-m4v",
]);

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "private, no-store",
      "CDN-Cache-Control": "no-store",
      "Cloudflare-CDN-Cache-Control": "no-store",
    },
  });
}

export const Route = createFileRoute("/api/admin/customer-care/media")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const url = new URL(request.url);
        const key = safeMediaKey(url.searchParams.get("asset") ?? "");
        if (!key || !key.startsWith("customer-care-media/")) {
          return json({ error: "Invalid customer-care media asset" }, 400);
        }

        const authorization = request.headers.get("authorization") ?? "";
        const token = authorization.startsWith("Bearer ") ? authorization.slice(7).trim() : "";
        if (!token) return json({ error: "Unauthorized" }, 401);

        const db = createClient<Database>(LIVE_DATABASE_URL, LIVE_DATABASE_KEY, {
          db: { schema: "public" },
          global: { headers: { Authorization: `Bearer ${token}` } },
          auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
        });
        const { data: claims, error: claimsError } = await db.auth.getClaims(token);
        const userId = claims?.claims?.sub;
        if (claimsError || typeof userId !== "string") return json({ error: "Unauthorized" }, 401);
        if (!allowRequest(`customer-care-media:${userId}`, 30, 60_000)) {
          return json({ error: "Too many requests" }, 429);
        }

        const [{ data: roles, error: roleError }, { data: permissions, error: permissionError }] = await Promise.all([
          db.from("user_roles").select("role").eq("user_id", userId),
          (db as any).from("employee_permissions").select("customer_care").eq("user_id", userId).maybeSingle(),
        ]);
        if (roleError || permissionError) return json({ error: "Authorization check failed" }, 403);
        const roleNames = (roles ?? []).map((row) => String(row.role));
        const canRead = roleNames.includes("super_admin") || roleNames.includes("admin") ||
          (roleNames.includes("employee") && permissions?.customer_care === true);
        if (!canRead) return json({ error: "Customer care permission required" }, 403);

        const bucket = getCloudflarePrivateR2Bucket<R2BucketLike>();
        if (!bucket) return json({ error: "R2 binding unavailable" }, 503);
        let object: R2ObjectLike | null;
        try {
          object = await bucket.get(key);
        } catch {
          return json({ error: "Media temporarily unavailable" }, 503);
        }
        if (!object) return json({ error: "Media not found" }, 404);

        const headers = new Headers();
        object.writeHttpMetadata?.(headers);
        const contentType = (headers.get("Content-Type") ?? "").split(";")[0].trim().toLowerCase();
        if (!ALLOWED_CONTENT_TYPES.has(contentType)) return json({ error: "Unsupported media type" }, 415);
        headers.set("Content-Type", contentType);
        headers.set("Content-Disposition", "inline");
        headers.set("Cache-Control", "private, no-store");
        headers.set("CDN-Cache-Control", "no-store");
        headers.set("Cloudflare-CDN-Cache-Control", "no-store");
        headers.set("X-Content-Type-Options", "nosniff");
        headers.set("Content-Security-Policy", "default-src 'none'; sandbox");
        headers.delete("Set-Cookie");
        return new Response(object.body, { status: 200, headers });
      },
    },
  },
});
