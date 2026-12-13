import { createClient } from "@supabase/supabase-js";
import { createFileRoute } from "@tanstack/react-router";
import type { Database } from "@/lib/personal-supabase/db.types";
import { getCloudflareR2Bucket } from "@/lib/cloudflare-r2.server";
import { LIVE_DATABASE_KEY, LIVE_DATABASE_URL } from "@/lib/personal-supabase/client";
import { allowRequest } from "@/lib/rate-limit";

type R2BucketLike = { put(key: string, value: string, options?: { httpMetadata?: { contentType?: string; cacheControl?: string } }): Promise<unknown> };
const POPUP_KEYS = ["home_nutrimix_popup_enabled","home_nutrimix_product_name","home_nutrimix_product_price","home_nutrimix_product_old_price","home_nutrimix_product_image","home_nutrimix_popup_heading","home_nutrimix_popup_description","home_nutrimix_accept_text","home_nutrimix_decline_text"] as const;
function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "private, no-store" } });
}
export const Route = createFileRoute("/api/admin/cache/site-settings")({
  server: { handlers: { POST: async ({ request }) => {
    const auth = request.headers.get("authorization") ?? "";
    const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
    if (!token) return json({ error: "Unauthorized" }, 401);
    const db = createClient<Database>(LIVE_DATABASE_URL, LIVE_DATABASE_KEY, {
      db: { schema: "public" }, global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    const { data: claims, error: claimsError } = await db.auth.getClaims(token);
    const userId = claims?.claims?.sub;
    if (claimsError || typeof userId !== "string") return json({ error: "Unauthorized" }, 401);
    if (!allowRequest(`site-settings-cache-publish:${userId}`, 20, 60_000)) return json({ error: "Too many requests" }, 429);
    const [{ data: roles, error: roleError }, { data: permissions, error: permissionError }] = await Promise.all([
      db.from("user_roles").select("role").eq("user_id", userId),
      db.from("employee_permissions").select("settings,all_api").eq("user_id", userId).maybeSingle(),
    ]);
    if (roleError || permissionError) return json({ error: "Authorization check failed" }, 403);
    const roleNames = (roles ?? []).map((row) => String(row.role));
    if (!(roleNames.includes("super_admin") || roleNames.includes("admin") || (roleNames.includes("employee") && permissions?.settings === true))) return json({ error: "Settings permission required" }, 403);
    const bucket = getCloudflareR2Bucket<R2BucketLike>();
    if (!bucket) return json({ error: "R2 binding unavailable" }, 503);
    const { data: rows, error } = await db.from("site_settings").select("settings").order("id", { ascending: true }).limit(10);
    if (error) return json({ error: "Could not load public settings" }, 503);
    const list = Array.isArray(rows) ? rows : [];
    const settings = list.reduce((merged, row) => ({ ...merged, ...((row?.settings as Record<string, unknown> | null) ?? {}) }), {} as Record<string, unknown>);
    for (const row of list) {
      const value = (row?.settings as Record<string, unknown> | null) ?? {};
      for (const key of POPUP_KEYS) if (key in value) settings[key] = value[key];
    }
    const first = (list[0]?.settings as Record<string, unknown> | null) ?? {};
    for (const key of ["minimum_home_order","minimum_home_order_enabled"]) if (Object.prototype.hasOwnProperty.call(first,key)) settings[key] = first[key];
    try {
      await bucket.put("__public_cache/site_settings.json", JSON.stringify({ settings }), { httpMetadata: { contentType: "application/json", cacheControl: "no-store" } });
    } catch { return json({ error: "Settings cache could not be published" }, 503); }
    return json({ ok: true });
  } } },
});
