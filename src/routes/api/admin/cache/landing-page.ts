import { createClient } from "@supabase/supabase-js";
import { createFileRoute } from "@tanstack/react-router";
import type { Database } from "@/lib/personal-supabase/db.types";
import { getCloudflareR2Bucket } from "@/lib/cloudflare-r2.server";
import { LIVE_DATABASE_KEY, LIVE_DATABASE_URL } from "@/lib/personal-supabase/client";
import { LANDING_PAGES_COLUMNS, LANDING_PRODUCT_COLUMNS } from "@/lib/read-columns";
import { allowRequest } from "@/lib/rate-limit";

type R2BucketLike = {
  put(key: string, value: string, options?: { httpMetadata?: { contentType?: string; cacheControl?: string } }): Promise<unknown>;
  delete(key: string): Promise<void>;
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "private, no-store" },
  });
}

export const Route = createFileRoute("/api/admin/cache/landing-page")({
  server: {
    handlers: {
      POST: async ({ request }) => {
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
        if (!allowRequest(`landing-cache-publish:${userId}`, 30, 60_000)) return json({ error: "Too many requests" }, 429);

        const input = await request.json().catch(() => null) as { slug?: unknown } | null;
        const slug = typeof input?.slug === "string" ? input.slug.trim() : "";
        if (!/^[a-zA-Z0-9_-]{1,160}$/.test(slug)) return json({ error: "Invalid landing page slug" }, 400);

        const [{ data: roles, error: roleError }, { data: permissions, error: permissionError }] = await Promise.all([
          db.from("user_roles").select("role").eq("user_id", userId),
          db.from("employee_permissions").select("landing_pages").eq("user_id", userId).maybeSingle(),
        ]);
        if (roleError || permissionError) return json({ error: "Authorization check failed" }, 403);
        const roleNames = (roles ?? []).map((row) => String(row.role));
        const canPublish = roleNames.includes("super_admin") || roleNames.includes("admin") ||
          (roleNames.includes("employee") && permissions?.landing_pages === true);
        if (!canPublish) return json({ error: "Landing page permission required" }, 403);

        const bucket = getCloudflareR2Bucket<R2BucketLike>();
        if (!bucket) return json({ error: "R2 binding unavailable" }, 503);

        const { data: page, error: pageError } = await db
          .from("landing_pages")
          .select(`${LANDING_PAGES_COLUMNS}, products(${LANDING_PRODUCT_COLUMNS})`)
          .eq("slug", slug)
          .eq("is_published", true)
          .maybeSingle();
        if (pageError) return json({ error: "Could not load saved landing page" }, 503);

        const key = `__public_cache/landing_pages/${encodeURIComponent(slug)}.json`;
        try {
          // A tombstone is also versioned, so unpublishing/deleting cannot leave
          // a previous published snapshot visible in any Cloudflare location.
          await bucket.put(key, JSON.stringify({ page: page ?? null }), {
            httpMetadata: { contentType: "application/json", cacheControl: "no-store" },
          });
        } catch {
          // Fail closed: remove an older snapshot if a publish write fails so the
          // public loader falls back to the canonical database rather than stale R2.
          await bucket.delete(key).catch(() => undefined);
          return json({ error: "Cache snapshot could not be published" }, 503);
        }

        return json({ ok: true, slug, published: Boolean(page) });
      },
    },
  },
});
