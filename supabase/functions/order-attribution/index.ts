import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const SECRET_NAME = "landing_purchase_dispatch";
const SECRET_HEADER = "x-landing-dispatch-secret";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SOURCES = new Set(["facebook_ads", "tiktok_ads", "organic", "direct", "unknown"]);

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function equalHex(a: string, b: string): boolean {
  if (!/^[0-9a-f]{64}$/i.test(a) || !/^[0-9a-f]{64}$/i.test(b)) return false;
  let difference = 0;
  for (let index = 0; index < 64; index += 1) difference |= a.charCodeAt(index) ^ b.charCodeAt(index);
  return difference === 0;
}

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response(null, { status: 204 });
  if (request.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405);

  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceKey) return json({ ok: false, error: "server_not_configured" }, 503);

  const supplied = request.headers.get(SECRET_HEADER) ?? "";
  if (supplied.length !== 64 || !/^[0-9a-f]{64}$/i.test(supplied)) {
    return json({ ok: false, error: "unauthorized" }, 401);
  }

  const db = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: secretRow, error: secretError } = await db
    .from("system_job_secrets").select("secret").eq("name", SECRET_NAME).maybeSingle();
  if (secretError || typeof secretRow?.secret !== "string" || !secretRow.secret.startsWith("sha256:")) {
    return json({ ok: false, error: "server_not_configured" }, 503);
  }
  if (!equalHex(await sha256Hex(supplied), secretRow.secret.slice(7))) {
    return json({ ok: false, error: "unauthorized" }, 401);
  }

  let body: unknown;
  try { body = await request.json(); } catch { return json({ ok: false, error: "invalid_json" }, 400); }
  const payload = body && typeof body === "object" ? body as Record<string, unknown> : {};
  const action = payload.action;
  const orderId = typeof payload.order_id === "string" ? payload.order_id : "";
  if (action !== "set" && action !== "get") return json({ ok: false, error: "invalid_action" }, 400);
  if (!UUID_RE.test(orderId)) return json({ ok: false, error: "invalid_order_id" }, 400);

  const { data: order, error: orderError } = await db.from("orders")
    .select("id,source,marketing_source,originated_from_import,originated_from_incomplete,total")
    .eq("id", orderId).maybeSingle();
  if (orderError) return json({ ok: false, error: "order_lookup_failed" }, 503);
  if (!order || order.source !== "web" || order.originated_from_import === true
      || order.originated_from_incomplete === true || Number(order.total ?? 0) <= 0) {
    return json({ ok: false, error: "order_not_eligible" }, 409);
  }

  if (action === "set") {
    const source = typeof payload.marketing_source === "string" && SOURCES.has(payload.marketing_source)
      ? payload.marketing_source : "unknown";
    const { data: updated, error: updateError } = await db.from("orders")
      .update({ marketing_source: source }).eq("id", orderId).select("marketing_source").maybeSingle();
    if (updateError || !updated) return json({ ok: false, error: "attribution_save_failed" }, 503);
    return json({ ok: true, marketing_source: updated.marketing_source });
  }

  const source = typeof order.marketing_source === "string" && SOURCES.has(order.marketing_source)
    ? order.marketing_source : "unknown";
  return json({ ok: true, marketing_source: source });
});
