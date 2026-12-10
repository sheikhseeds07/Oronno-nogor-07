import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.57.4";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "authorization, apikey, content-type, x-client-info",
    "access-control-allow-methods": "POST, OPTIONS",
  },
});

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return json({ ok: true });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceKey) return json({ error: "Server configuration missing" }, 500);
  const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

  const url = new URL(req.url);
  const segments = url.pathname.split("/").filter(Boolean);
  const routeSecret = url.searchParams.get("token") || (segments.length >= 4 ? segments[segments.length - 1] : "");

  // Provider callback: URL contains an unguessable, server-generated token.
  if (routeSecret && routeSecret !== "crisal-ai-webhook") {
    const { data: config, error: configError } = await admin
      .from("crisal_ai_webhook_config").select("webhook_token").eq("id", true).maybeSingle();
    if (configError) return json({ error: "Webhook configuration unavailable" }, 500);
    if (!config?.webhook_token || routeSecret !== config.webhook_token) return json({ error: "Not found" }, 404);

    let raw: Record<string, unknown>;
    try {
      const parsed = await req.json();
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return json({ error: "Invalid payload" }, 400);
      raw = parsed as Record<string, unknown>;
    } catch { return json({ error: "Invalid JSON" }, 400); }

    const payload = (raw.data && typeof raw.data === "object" && !Array.isArray(raw.data))
      ? raw.data as Record<string, unknown> : raw;
    const eventName = String(raw.event ?? raw.type ?? payload.event ?? payload.type ?? "");
    if (eventName && eventName !== "order_confirmation.completed") return json({ ok: true, ignored: true });
    const sessionId = String(payload.session_id ?? "").trim();
    const outcome = String(payload.outcome ?? "").trim();
    if (!sessionId || sessionId.length > 200 || !["called", "failed", "to_retry"].includes(outcome)) {
      return json({ error: "Missing or invalid session_id/outcome" }, 422);
    }

    const providerOrderId = String(payload.order_id ?? "").trim();
    let orderId: string | null = null;
    let invoiceNo: string | null = providerOrderId || null;
    if (providerOrderId) {
      const { data: byInvoice } = await admin.from("orders").select("id,invoice_no")
        .eq("invoice_no", providerOrderId).maybeSingle();
      if (byInvoice) {
        orderId = byInvoice.id;
        invoiceNo = byInvoice.invoice_no;
      } else if (uuidPattern.test(providerOrderId)) {
        const { data: byId } = await admin.from("orders").select("id,invoice_no")
          .eq("id", providerOrderId).maybeSingle();
        if (byId) {
          orderId = byId.id;
          invoiceNo = byId.invoice_no;
        }
      }
    }

    const postCallStatus = payload.post_call_status == null ? null : String(payload.post_call_status).slice(0, 100);
    const callDisposition = payload.call_disposition == null ? null : String(payload.call_disposition).slice(0, 120);
    const duration = Number(payload.duration_sec);
    const credits = Number(payload.credits_used);
    const { error: saveError } = await admin.from("crisal_ai_call_events").upsert({
      order_id: orderId,
      invoice_no: invoiceNo,
      session_id: sessionId,
      outcome,
      post_call_status: postCallStatus,
      call_disposition: callDisposition,
      duration_sec: Number.isFinite(duration) && duration >= 0 ? Math.trunc(duration) : null,
      credits_used: Number.isFinite(credits) && credits >= 0 ? credits : null,
      error_reason: payload.error_reason == null ? null : String(payload.error_reason).slice(0, 500),
      received_at: new Date().toISOString(),
    }, { onConflict: "session_id" });
    if (saveError) return json({ error: "Could not save call result" }, 500);

    // Intentionally do not update orders.status, confirmed_at, tags, courier fields, or pixels.
    return json({ ok: true, saved: true, matched_order: Boolean(orderId) });
  }

  // Admin-only dashboard requests. Authenticate the user's Supabase session and CEO role.
  const authHeader = req.headers.get("authorization") || "";
  const accessToken = authHeader.toLowerCase().startsWith("bearer ") ? authHeader.slice(7).trim() : "";
  if (!accessToken) return json({ error: "Unauthorized" }, 401);
  const { data: authData, error: authError } = await admin.auth.getUser(accessToken);
  if (authError || !authData.user) return json({ error: "Unauthorized" }, 401);
  const { data: roles, error: roleError } = await admin.from("user_roles").select("role").eq("user_id", authData.user.id);
  if (roleError) return json({ error: "Could not verify access" }, 500);
  if (!(roles ?? []).some((r: { role: string }) => r.role === "super_admin")) return json({ error: "CEO access required" }, 403);

  let body: Record<string, unknown>;
  try {
    const parsed = await req.json();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return json({ error: "Invalid request" }, 400);
    body = parsed as Record<string, unknown>;
  } catch { return json({ error: "Invalid JSON" }, 400); }

  const action = String(body.action ?? "");
  if (action === "get_config") {
    const { data: config, error } = await admin.from("crisal_ai_webhook_config")
      .select("webhook_token").eq("id", true).maybeSingle();
    if (error || !config?.webhook_token) return json({ error: "Webhook is not configured" }, 500);
    return json({
      ok: true,
      webhook_url: `${supabaseUrl.replace(/\/$/, "")}/functions/v1/crisal-ai-webhook?token=${config.webhook_token}`,
      event: "order_confirmation.completed",
    });
  }

  if (action === "list_events") {
    const search = String(body.search ?? "").trim().slice(0, 80);
    let query = admin.from("crisal_ai_call_events")
      .select("id,order_id,invoice_no,session_id,outcome,post_call_status,call_disposition,duration_sec,error_reason,received_at")
      .order("received_at", { ascending: false }).limit(100);
    if (search) query = query.ilike("invoice_no", `%${search.replace(/[%_,]/g, "")}%`);
    const { data, error } = await query;
    if (error) return json({ error: "Could not load call results" }, 500);
    return json({ ok: true, events: data ?? [] });
  }

  return json({ error: "Unsupported action" }, 400);
});
