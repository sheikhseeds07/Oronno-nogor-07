import { createClient } from "@supabase/supabase-js";
import { createFileRoute } from "@tanstack/react-router";
import type { Database } from "@/lib/personal-supabase/db.types";
import { getCloudflareR2Bucket } from "@/lib/cloudflare-r2.server";
import { LIVE_DATABASE_KEY, LIVE_DATABASE_URL } from "@/lib/personal-supabase/client";
import { LANDING_PAGES_COLUMNS, LANDING_PRODUCT_COLUMNS } from "@/lib/read-columns";
import { allowRequest } from "@/lib/rate-limit";

type R2BucketLike = {
  put(key: string, value: string, options?: { httpMetadata?: { contentType?: string; cacheControl?: string } }): Promise<unknown>;
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "private, no-store" },
  });
}

export const Route = createFileRoute("/api/admin/cache/refresh-public")({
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
        if (!allowRequest(`public-cache-refresh:${userId}`, 5, 60_000)) return json({ error: "Too many requests" }, 429);

        const [{ data: roles, error: roleError }, { data: permissions, error: permissionError }] = await Promise.all([
          db.from("user_roles").select("role").eq("user_id", userId),
          db.from("employee_permissions").select("products,landing_pages").eq("user_id", userId).maybeSingle(),
        ]);
        if (roleError || permissionError) return json({ error: "Authorization check failed" }, 403);
        const roleNames = (roles ?? []).map((row) => String(row.role));
        const canRefresh = roleNames.includes("super_admin") || roleNames.includes("admin") ||
          (roleNames.includes("employee") && (permissions?.products === true || permissions?.landing_pages === true));
        if (!canRefresh) return json({ error: "Product or landing page permission required" }, 403);

        const bucket = getCloudflareR2Bucket<R2BucketLike>();
        if (!bucket) return json({ error: "R2 binding unavailable" }, 503);
        const { data: pages, error } = await db
          .from("landing_pages")
          .select(`${LANDING_PAGES_COLUMNS}, products(${LANDING_PRODUCT_COLUMNS})`)
          .eq("is_published", true)
          .limit(1000);
        if (error) return json({ error: "Could not load published landing pages" }, 503);

        try {
          for (const page of pages ?? []) {
            const slug = String(page.slug ?? "");
            if (!/^[a-zA-Z0-9_-]{1,160}$/.test(slug)) continue;
            await bucket.put(`__public_cache/landing_pages/${encodeURIComponent(slug)}.json`, JSON.stringify({ page }), {
              httpMetadata: { contentType: "application/json", cacheControl: "no-store" },
            });
          }
        } catch {
          return json({ error: "One or more landing page snapshots could not be refreshed" }, 503);
        }

        return json({ ok: true, refreshed: pages?.length ?? 0 });
      },
    },
  },
});
