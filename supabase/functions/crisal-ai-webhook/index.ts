import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.57.4";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "authorization, apikey, content-type, x-client-info, x-crisal-worker-token",
    "access-control-allow-methods": "POST, OPTIONS",
  },
});
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const safeArtifactUrl = (value: unknown): string | null => {
  if (typeof value !== "string" || value.length > 2048) return null;
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:" ? parsed.toString() : null;
  } catch { return null; }
};
const API_ENDPOINT = "https://console.crisalai.com/client/api/order-confirmation";

type CachedAdminAuth = { expiresAt: number; userId: string; roles: Array<{ role: string }> };
const adminAuthCache = new Map<string, CachedAdminAuth>();
const adminAuthInFlight = new Map<string, Promise<CachedAdminAuth | null>>();
const ADMIN_AUTH_CACHE_TTL_MS = 60_000;
const ADMIN_AUTH_CACHE_MAX = 1000;

async function hashAccessToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function loadAdminAuth(admin: ReturnType<typeof createClient>, token: string) {
  const key = await hashAccessToken(token);
  const now = Date.now();
  const cached = adminAuthCache.get(key);
  if (cached && cached.expiresAt > now) return cached;
  if (cached) adminAuthCache.delete(key);

  // Coalesce simultaneous requests for the same bearer token without extending
  // the verification cache lifetime or changing authorization decisions.
  const pending = adminAuthInFlight.get(key);
  if (pending) return pending;

  const request = (async (): Promise<CachedAdminAuth | null> => {
    const { data: authData, error: authError } = await admin.auth.getUser(token);
    if (authError || !authData.user) return null;
    const authUserId = authData.user.id;
    const { data: roles, error: roleError } = await admin.from("user_roles").select("role").eq("user_id", authUserId);
    if (roleError) throw roleError;

    for (const [cacheKey, entry] of adminAuthCache) {
      if (entry.expiresAt <= now) adminAuthCache.delete(cacheKey);
    }
    while (adminAuthCache.size >= ADMIN_AUTH_CACHE_MAX) {
      const oldest = adminAuthCache.keys().next().value;
      if (!oldest) break;
      adminAuthCache.delete(oldest);
    }

    const value: CachedAdminAuth = {
      userId: authUserId,
      roles: (roles ?? []).map((row: { role: string }) => ({ role: String(row.role) })),
      expiresAt: now + ADMIN_AUTH_CACHE_TTL_MS,
    };
    adminAuthCache.set(key, value);
    return value;
  })();

  adminAuthInFlight.set(key, request);
  try {
    return await request;
  } finally {
    if (adminAuthInFlight.get(key) === request) adminAuthInFlight.delete(key);
  }
}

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

  // Provider webhook: the unguessable URL token is checked server-side.
  if (routeSecret && routeSecret !== "crisal-ai-webhook") {
    const { data: config, error: configError } = await admin.from("crisal_ai_webhook_config")
      .select("webhook_token").eq("id", true).maybeSingle();
    if (configError) return json({ error: "Webhook configuration unavailable" }, 500);
    if (!config?.webhook_token || routeSecret !== config.webhook_token) return json({ error: "Not found" }, 404);

    let raw: Record<string, unknown>;
    try {
      const parsed = await req.json();
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return json({ error: "Invalid payload" }, 400);
      raw = parsed as Record<string, unknown>;
    } catch { return json({ error: "Invalid JSON" }, 400); }

    const payload = raw.data && typeof raw.data === "object" && !Array.isArray(raw.data)
      ? raw.data as Record<string, unknown> : raw;
    const diagnosticFields = ["event", "type", "session_id", "outcome", "post_call_status", "call_disposition", "duration_sec", "error_reason", "error_code", "provider_error", "hangup_reason", "end_reason", "termination_reason", "call_status", "status", "reason", "request_id", "call_id"];
    const diagnostic: Record<string, unknown> = {};
    for (const key of diagnosticFields) if (payload[key] != null) diagnostic[key] = String(payload[key]).slice(0, 300);
    const eventName = String(raw.event ?? raw.type ?? payload.event ?? payload.type ?? "");
    if (eventName && eventName !== "order_confirmation.completed") return json({ ok: true, ignored: true });
    const sessionId = String(payload.session_id ?? "").trim();
    const outcome = String(payload.outcome ?? "").trim();
    if (!sessionId || sessionId.length > 200 || !["called", "failed", "to_retry"].includes(outcome)) {
      return json({ error: "Missing or invalid session_id/outcome" }, 422);
    }
    // Keep diagnostic detail for failed/retry events; successful webhooks are not logged.
    if (outcome !== "called" || payload.error_reason != null || payload.error_code != null || payload.provider_error != null) {
      console.warn("crisal_webhook_event", JSON.stringify(diagnostic));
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
        if (byId) { orderId = byId.id; invoiceNo = byId.invoice_no; }
      }
    }

    const postCallStatus = payload.post_call_status == null ? null : String(payload.post_call_status).slice(0, 100);
    const callDisposition = payload.call_disposition == null ? null : String(payload.call_disposition).slice(0, 120);
    const duration = Number(payload.duration_sec);
    const credits = Number(payload.credits_used);
    const { error: saveError } = await admin.from("crisal_ai_call_events").upsert({
      order_id: orderId, invoice_no: invoiceNo, session_id: sessionId, outcome,
      post_call_status: postCallStatus, call_disposition: callDisposition,
      duration_sec: Number.isFinite(duration) && duration >= 0 ? Math.trunc(duration) : null,
      credits_used: Number.isFinite(credits) && credits >= 0 ? credits : null,
      error_reason: payload.error_reason == null ? null : String(payload.error_reason).slice(0, 500),
      recording_url: safeArtifactUrl(payload.recording_url),
      transcript_url: safeArtifactUrl(payload.transcript_url),
      received_at: new Date().toISOString(),
    }, { onConflict: "session_id" });
    if (saveError) return json({ error: "Could not save call result" }, 500);

    const { data: queueRow } = await admin.from("crisal_ai_call_queue")
      .select("id,attempts,order_id").eq("session_id", sessionId).maybeSingle();
    if (queueRow) {
      const { data: settings } = await admin.from("crisal_ai_webhook_config")
        .select("max_attempts,retry_interval_minutes").eq("id", true).maybeSingle();
      const disposition = String(callDisposition ?? "").trim().toLowerCase().replace(/[ -]/g, "_");
      const callDuration = Number(payload.duration_sec ?? 0);
      const normalizedError = String(payload.error_reason ?? "").trim().toLowerCase();
      // Retry only calls that clearly never reached a conversation:
      // no-answer/busy dispositions, or an explicit zero-duration provider call failure.
      const isNoAnswer = outcome === "failed" && ["no_answer", "unanswered", "busy"].includes(disposition);
      const isProviderCallFailure = outcome === "failed" && callDuration === 0 &&
        !disposition && ["call failed", "call_failure", "provider call failed"].includes(normalizedError);
      const shouldRetry = isNoAnswer || isProviderCallFailure;
      const retryReason = isNoAnswer
        ? "Customer did not answer / number busy; retry scheduled"
        : "Provider call failed before connection; retry scheduled";
      const maxAttempts = Number(settings?.max_attempts ?? 3);
      const retryMinutes = Number(settings?.retry_interval_minutes ?? 15);
      if (shouldRetry && queueRow.attempts < maxAttempts) {
        await admin.from("crisal_ai_call_queue").update({
          status: "retry",
          next_attempt_at: new Date(Date.now() + retryMinutes * 60000).toISOString(),
          last_error: retryReason,
          session_id: null,
          updated_at: new Date().toISOString(),
        }).eq("id", queueRow.id);
      } else {
        if (isNoAnswer && queueRow.attempts >= maxAttempts) {
          await admin.from("crisal_ai_call_events").update({ post_call_status: "no_answer" }).eq("session_id", sessionId);
        }
        await admin.from("crisal_ai_call_queue").update({
          status: outcome === "called" ? "completed" : "failed",
          updated_at: new Date().toISOString(),
          last_error: shouldRetry && queueRow.attempts >= maxAttempts
            ? (isNoAnswer ? "Customer did not answer after maximum call attempts" : "Provider call failed after maximum call attempts")
            : payload.error_reason == null ? null : String(payload.error_reason).slice(0, 500),
        }).eq("id", queueRow.id);
      }
    }
    // Never update orders.status, confirmed_at, courier fields, tags, or pixels.
    return json({ ok: true, saved: true, matched_order: Boolean(orderId) });
  }

  // Private scheduled worker. Its random token is held in the private config table and Vault.
  const workerToken = req.headers.get("x-crisal-worker-token") || "";
  if (workerToken) {
    const { data: cfg, error: cfgError } = await admin.from("crisal_ai_webhook_config")
      .select("worker_token,api_token,auto_call_enabled,enabled_at,first_call_delay_minutes,max_attempts,retry_interval_minutes,courier_min_delivery_ratio,courier_min_parcel_count,calls_paused")
      .eq("id", true).maybeSingle();
    if (cfgError) return json({ error: "Worker configuration unavailable" }, 500);
    if (!cfg?.worker_token || workerToken !== cfg.worker_token) return json({ error: "Unauthorized" }, 401);
    // Global paid-call kill switch: blocks automatic AND manually queued calls while paused.
    if (cfg.calls_paused === true) return json({ ok: true, skipped: "calls_paused" });
    if (!cfg.api_token) return json({ ok: true, skipped: "missing_api_token" });

    let enqueuedCount = 0;
    if (cfg.auto_call_enabled && cfg.enabled_at) {
      const cutoff = new Date(Date.now() - cfg.first_call_delay_minutes * 60000).toISOString();
      const { data, error: enqueueError } = await admin.rpc("enqueue_crisal_ai_orders", {
        p_enabled_at: cfg.enabled_at,
        p_cutoff: cutoff,
      });
      if (enqueueError) return json({ error: "Could not enqueue eligible orders" }, 500);
      enqueuedCount = Number(data) || 0;
    }

    // A worker interrupted after claiming an item must not silently leave it stuck.
    // The provider request may already have reached Crisal, so flag it for review rather than resending blindly.
    await admin.from("crisal_ai_call_queue").update({
      status: "failed",
      last_error: "Worker stopped while sending; provider acceptance is uncertain. Check Crisal session before retrying to avoid a duplicate call.",
      updated_at: new Date().toISOString(),
    }).eq("status", "sending").lt("updated_at", new Date(Date.now() - 15 * 60000).toISOString());

    const { data: dueRows, error: queueError } = await admin.from("crisal_ai_call_queue")
      .select("id,order_id,invoice_no,attempts,manual_override")
      .in("status", ["pending", "retry"]).lte("next_attempt_at", new Date().toISOString())
      .order("manual_override", { ascending: false }).order("status", { ascending: true }).order("next_attempt_at", { ascending: true }).limit(1);
    if (queueError) return json({ error: "Could not load call queue" }, 500);

    // Claim a bounded batch first, then load order and item data in two shared reads.
    // Conditional status updates prevent two overlapping cron invocations from claiming the same row.
    const claimResults = await Promise.all((dueRows ?? []).map(async (item: any) => {
      const { data: claimed } = await admin.from("crisal_ai_call_queue")
        .update({ status: "sending", updated_at: new Date().toISOString() })
        .eq("id", item.id).in("status", ["pending", "retry"])
        .select("id").maybeSingle();
      return claimed ? item : null;
    }));
    const claimedRows = claimResults.filter((item: any) => item !== null);
    if (!claimedRows.length) return json({ ok: true, enqueued: Number(enqueuedCount) || 0, sent: 0, concurrency: 8 });

    const orderIds = [...new Set(claimedRows.map((item: any) => item.order_id))];
    const [{ data: batchOrders, error: batchOrdersError }, { data: batchProducts, error: batchProductsError }] = await Promise.all([
      admin.from("orders")
        .select("id,invoice_no,customer_name,customer_phone,customer_address,thana,district,delivery_fee,source,status,originated_from_import,originated_from_incomplete")
        .in("id", orderIds),
      admin.from("order_items")
        .select("order_id,product_name,quantity,price")
        .in("order_id", orderIds),
    ]);
    const orderById = new Map((batchOrders ?? []).map((order: any) => [order.id, order]));
    const productsByOrder = new Map<string, any[]>();
    for (const product of batchProducts ?? []) {
      const rows = productsByOrder.get(product.order_id) ?? [];
      rows.push(product);
      productsByOrder.set(product.order_id, rows);
    }

    let sent = 0;
    const processItem = async (item: any) => {
      const { data: livePause, error: livePauseError } = await admin.from("crisal_ai_webhook_config")
        .select("calls_paused").eq("id", true).maybeSingle();
      if (livePauseError || livePause?.calls_paused === true) {
        await admin.from("crisal_ai_call_queue").update({
          status: "skipped",
          manual_override: true,
          last_error: "Global Auto Call pause is active or could not be verified. Manual review required before any call.",
          updated_at: new Date().toISOString(),
        }).eq("id", item.id).in("status", ["pending", "retry", "sending"]);
        return;
      }
      const nextAttempt = Number(item.attempts || 0) + 1;
      if (batchOrdersError || batchProductsError) {
        await admin.from("crisal_ai_call_queue").update({
          status: "retry",
          next_attempt_at: new Date(Date.now() + 5 * 60000).toISOString(),
          last_error: "Could not load batched order data; retrying safely.",
          updated_at: new Date().toISOString(),
        }).eq("id", item.id);
        return;
      }
      const order = orderById.get(item.order_id) as any;
      const autoEligible = order && order.originated_from_incomplete !== true && ((order.source === "web" && (order.status === "web_pending" || (order.originated_from_import === true && order.status === "pending"))) || (order.source === "manual" && order.status === "pending"));
      if (!order || (!item.manual_override && !autoEligible)) {
        await admin.from("crisal_ai_call_queue").update({ status: "skipped", last_error: "Order no longer eligible (status/source changed)", updated_at: new Date().toISOString() }).eq("id", item.id);
        return;
      }

      if (!item.manual_override) {
      const courierMinRatio = Math.max(0, Math.min(100, Number(cfg.courier_min_delivery_ratio ?? 80)));
      const courierMinParcels = Math.max(0, Number(cfg.courier_min_parcel_count ?? 3));
      let courierHistory: Record<string, unknown> = {};
      try {
        const historyResponse = await fetch(supabaseUrl + "/functions/v1/courier-history-bridge", {
          method: "POST",
          headers: { "content-type": "application/json", "authorization": "Bearer " + serviceKey, "apikey": serviceKey, "x-crisal-worker-token": workerToken },
          body: JSON.stringify({ phone: String(order.customer_phone || "") }),
          signal: AbortSignal.timeout(12000),
        });
        courierHistory = await historyResponse.json().catch(() => ({})) as Record<string, unknown>;
        if (!historyResponse.ok || courierHistory.error || courierHistory.stale === true) {
          await admin.from("crisal_ai_call_queue").update({
            status: "retry",
            next_attempt_at: new Date(Date.now() + 5 * 60000).toISOString(),
            last_error: "Courier history temporarily unavailable; eligibility check will retry before any AI call.",
            updated_at: new Date().toISOString(),
          }).eq("id", item.id);
          return;
        }
      } catch {
        await admin.from("crisal_ai_call_queue").update({
          status: "retry",
          next_attempt_at: new Date(Date.now() + 5 * 60000).toISOString(),
          last_error: "Courier history lookup failed; retrying eligibility check before any AI call.",
          updated_at: new Date().toISOString(),
        }).eq("id", item.id);
        return;
      }
      if (courierHistory.configured !== true) {
        await admin.from("crisal_ai_call_queue").update({
          status: "skipped",
          last_error: "কুরিয়ার ইতিহাস পাওয়া যায়নি বা Hoorin API চালু নেই; ম্যানুয়াল যাচাই প্রয়োজন। AI কল দেওয়া হয়নি।",
          updated_at: new Date().toISOString(),
        }).eq("id", item.id);
        return;
      }
      const overall = courierHistory.overall && typeof courierHistory.overall === "object"
        ? courierHistory.overall as Record<string, unknown> : {};
      const courierTotal = Math.max(0, Number(overall.total) || 0);
      const courierDelivered = Math.max(0, Number(overall.success) || 0);
      const courierRatio = courierTotal > 0 ? (courierDelivered / courierTotal) * 100 : 0;
      if (courierTotal < courierMinParcels || courierRatio < courierMinRatio) {
        const reason = courierTotal < courierMinParcels
          ? `কুরিয়ার ইতিহাসে পূর্বের পার্সেল ${courierTotal}টি; ন্যূনতম ${courierMinParcels}টি প্রয়োজন। AI কল দেওয়া হয়নি।`
          : `কুরিয়ার ডেলিভারি রেশিও ${courierRatio.toFixed(1)}%; ন্যূনতম ${courierMinRatio}% প্রয়োজন। AI কল দেওয়া হয়নি।`;
        await admin.from("crisal_ai_call_queue").update({
          status: "skipped", last_error: reason, updated_at: new Date().toISOString(),
        }).eq("id", item.id);
        return;
      }

      }

      const products = productsByOrder.get(order.id) ?? [];
      const cartProducts: Array<{ product_name: string; product_price: string }> = [];
      for (const p of products) {
        const qty = Math.max(0, Math.min(50, Number(p.quantity) || 0));
        const price = Number(p.price);
        if (!p.product_name || qty < 1 || !Number.isFinite(price) || price <= 0) continue;
        for (let i = 0; i < qty; i++) cartProducts.push({ product_name: String(p.product_name).slice(0, 200), product_price: String(price) });
      }
      if (!cartProducts.length) {
        await admin.from("crisal_ai_call_queue").update({ status: "failed", last_error: "No valid paid products for Crisal API", updated_at: new Date().toISOString() }).eq("id", item.id);
        return;
      }

      await admin.from("crisal_ai_call_queue").update({
        attempts: nextAttempt, updated_at: new Date().toISOString(),
      }).eq("id", item.id);

      const address = [order.customer_address, order.thana, order.district].filter(Boolean).join(", ");
      const requestBody = {
        phone_number: String(order.customer_phone || ""),
        customer_name: String(order.customer_name || ""),
        ...(address ? { address } : {}),
        delivery_cost: String(Math.max(0, Number(order.delivery_fee) || 0)),
        order_id: String(order.invoice_no || order.id),
        cart_products: cartProducts,
      };
      let response: Response;
      let responseBody: Record<string, unknown> = {};
      try {
        response = await fetch(API_ENDPOINT, {
          method: "POST",
          headers: { "content-type": "application/json", "authorization": "Bearer " + cfg.api_token },
          body: JSON.stringify(requestBody),
          signal: AbortSignal.timeout(20000),
        });
        const parsed = await response.json().catch(() => ({}));
        responseBody = parsed && typeof parsed === "object" ? parsed as Record<string, unknown> : {};
        if (!response.ok || responseBody.ok === false || responseBody.error != null) {
          const responseDiagnostic: Record<string, unknown> = { http_status: response.status };
          for (const key of ["ok", "message", "error", "code", "status", "request_id", "session_id"]) {
            if (responseBody[key] != null) responseDiagnostic[key] = String(responseBody[key]).slice(0, 300);
          }
          console.warn("crisal_api_response", JSON.stringify(responseDiagnostic));
        }
      } catch (error) {
        // A timeout is ambiguous: Crisal may have accepted the call before the connection dropped.
        // Do not auto-resend an ambiguous request, because that could call the customer twice.
        await admin.from("crisal_ai_call_queue").update({
          status: "failed",
          last_error: ("API response uncertain; verify Crisal session before any manual retry. " + String(error)).slice(0, 500),
          updated_at: new Date().toISOString(),
        }).eq("id", item.id);
        return;
      }

      const sessionId = String(responseBody.session_id ?? "").trim();
      if (response.ok && responseBody.ok === true && sessionId) {
        const { error: queueSaveError } = await admin.from("crisal_ai_call_queue").update({
          status: "queued", session_id: sessionId, last_error: null, updated_at: new Date().toISOString(),
        }).eq("id", item.id);
        if (!queueSaveError) {
          // A very fast provider callback can arrive before this worker stores the session id.
          // Preserve that real callback instead of overwriting it with the synthetic queued row.
          const { data: earlyEvent } = await admin.from("crisal_ai_call_events")
            .select("outcome,post_call_status,error_reason,call_disposition,duration_sec").eq("session_id", sessionId).maybeSingle();
          if (earlyEvent && earlyEvent.post_call_status !== "queued") {
            const earlyDisposition = String(earlyEvent.call_disposition ?? "").trim().toLowerCase().replace(/[ -]/g, "_");
            const earlyNoAnswer = ["no_answer", "unanswered", "busy"].includes(earlyDisposition);
            const earlyDuration = Number(earlyEvent.duration_sec ?? 0);
            const earlyShortInterruptedCall = earlyEvent.outcome === "called" &&
              earlyDisposition === "customer_ended" && earlyDuration > 0 && earlyDuration <= 3;
            const earlyConfirmedFailure = earlyEvent.outcome === "failed" &&
              earlyDuration === 0 && !earlyDisposition;
            if ((earlyEvent.outcome === "to_retry" || earlyNoAnswer || earlyShortInterruptedCall) && nextAttempt < cfg.max_attempts) {
              await admin.from("crisal_ai_call_queue").update({
                status: "retry", session_id: null,
                next_attempt_at: new Date(Date.now() + cfg.retry_interval_minutes * 60000).toISOString(),
                last_error: earlyShortInterruptedCall ? "Call connected but ended within 3 seconds; retry scheduled" : earlyEvent.error_reason || (earlyNoAnswer ? "Customer did not answer; retry scheduled" : "Provider requested retry"),
                updated_at: new Date().toISOString(),
              }).eq("id", item.id);
            } else {
              if (earlyNoAnswer && nextAttempt >= cfg.max_attempts) {
                await admin.from("crisal_ai_call_events").update({ post_call_status: "no_answer" }).eq("session_id", sessionId);
              }
              if (earlyShortInterruptedCall) {
                await admin.from("crisal_ai_call_events").update({ post_call_status: "needs_attention" }).eq("session_id", sessionId);
              }
              await admin.from("crisal_ai_call_queue").update({
                status: earlyEvent.outcome === "called" ? "completed" : "failed",
                last_error: earlyShortInterruptedCall
                  ? "Call connected but ended within 3 seconds; retry scheduled after 15 minutes"
                  : earlyNoAnswer && nextAttempt >= cfg.max_attempts
                    ? "Customer did not answer after maximum call attempts"
                    : earlyEvent.error_reason || null,
                updated_at: new Date().toISOString(),
              }).eq("id", item.id);
            }
          } else {
            await admin.from("crisal_ai_call_events").upsert({
              order_id: order.id, invoice_no: order.invoice_no, session_id: sessionId,
              outcome: "to_retry", post_call_status: "queued", call_disposition: null,
              duration_sec: null, credits_used: null, error_reason: null, received_at: new Date().toISOString(),
            }, { onConflict: "session_id", ignoreDuplicates: true });
          }
          sent++;
        }
      } else {
        const code = response.status;
        const providerError = String(responseBody.message ?? responseBody.error ?? ("Crisal API HTTP " + code)).slice(0, 500);
        const balanceFailure = code === 402 ||
          /insufficient\s+balance|low\s+balance|balance\s+exhausted|not enough (credits|balance)|insufficient credits/i.test(providerError);
        if (balanceFailure) {
          const pauseMessage = "Crisal balance exhausted. Global Auto Call paused; this and all waiting calls require manual review and re-queue after balance top-up.";
          const { error: pauseError } = await admin.from("crisal_ai_webhook_config")
            .update({ calls_paused: true }).eq("id", true);
          if (pauseError) console.error("crisal_balance_pause_config_failed", pauseError.message);
          const { error: queuePauseError } = await admin.from("crisal_ai_call_queue").update({
            status: "skipped",
            manual_override: true,
            last_error: pauseMessage,
            updated_at: new Date().toISOString(),
          }).in("status", ["pending", "retry", "sending"]);
          if (queuePauseError) console.error("crisal_balance_pause_queue_failed", queuePauseError.message);
          const { error: oldFailureError } = await admin.from("crisal_ai_call_queue").update({
            status: "skipped",
            manual_override: true,
            last_error: pauseMessage,
            updated_at: new Date().toISOString(),
          }).eq("status", "failed").or("last_error.ilike.%HTTP 402%,last_error.ilike.%Insufficient Balance%,last_error.ilike.%low balance%");
          if (oldFailureError) console.error("crisal_balance_pause_old_failures_failed", oldFailureError.message);
          console.warn("crisal_balance_guard_activated", JSON.stringify({ http_status: code }));
          return;
        }
        // Rate limiting can retry safely; all other errors require manual review.
        const retryable = code === 429;
        await admin.from("crisal_ai_call_queue").update({
          status: retryable ? "retry" : "failed",
          next_attempt_at: new Date(Date.now() + cfg.retry_interval_minutes * 60000).toISOString(),
          last_error: providerError,
          updated_at: new Date().toISOString(),
        }).eq("id", item.id);
      }
    };
    // Process one provider request per scheduler run. This prevents a low-balance response
    // from racing with several already-started paid calls in the same batch.
    for (const item of claimedRows) await processItem(item);
    return json({ ok: true, enqueued: Number(enqueuedCount) || 0, sent, processed: claimedRows.length, concurrency: 1 });
  }

  // Admin-only dashboard requests.
  const authHeader = req.headers.get("authorization") || "";
  const accessToken = authHeader.toLowerCase().startsWith("bearer ") ? authHeader.slice(7).trim() : "";
  if (!accessToken) return json({ error: "Unauthorized" }, 401);
  let adminAuth: Awaited<ReturnType<typeof loadAdminAuth>>;
  try {
    adminAuth = await loadAdminAuth(admin, accessToken);
  } catch {
    return json({ error: "Could not verify access" }, 500);
  }
  if (!adminAuth) return json({ error: "Unauthorized" }, 401);
  const authUserId = adminAuth.userId;
  const roles = adminAuth.roles;

  let body: Record<string, unknown>;
  try {
    const parsed = await req.json();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return json({ error: "Invalid request" }, 400);
    body = parsed as Record<string, unknown>;
  } catch { return json({ error: "Invalid JSON" }, 400); }

  const action = String(body.action ?? "");

  // Recording links are returned only to staff who can already open this order.
  if (action === "get_call_artifacts") {
    const orderId = String(body.order_id ?? "").trim();
    if (!uuidPattern.test(orderId)) return json({ error: "Invalid order ID" }, 422);
    const roleNames = (roles ?? []).map((r: { role: string }) => r.role);
    const elevated = roleNames.some((role: string) => role === "super_admin" || role === "admin");
    const employee = roleNames.includes("employee");
    const [{ data: order, error: orderError }, { data: employeeRow, error: employeeError }] = await Promise.all([
      admin.from("orders").select("id,status,assigned_to").eq("id", orderId).maybeSingle(),
      employee ? admin.from("employees").select("user_id").eq("user_id", authUserId).eq("is_active", true).maybeSingle()
        : Promise.resolve({ data: null, error: null }),
    ]);
    if (orderError || employeeError) return json({ error: "Could not verify order access" }, 500);
    if (!order) return json({ error: "Order not found" }, 404);
    const employeeCanRead = employee && !!employeeRow;
    if (!elevated && !employeeCanRead) return json({ error: "এই অর্ডারের কল রেকর্ডিং দেখার অনুমতি নেই" }, 403);
    const { data: events, error: eventsError } = await admin.from("crisal_ai_call_events")
      .select("session_id,recording_url,transcript_url,duration_sec,received_at")
      .eq("order_id", orderId).order("received_at", { ascending: false }).limit(10);
    if (eventsError) return json({ error: "Could not load call recording" }, 500);
    const event = (events ?? []).find((row: any) => row.recording_url || row.transcript_url);
    return json({
      ok: true,
      artifacts: event ? {
        recording_url: safeArtifactUrl(event.recording_url),
        transcript_url: safeArtifactUrl(event.transcript_url),
        duration_sec: event.duration_sec,
        received_at: event.received_at,
      } : null,
    });
  }

  // Transcript is available to the same staff who can open this order's call recording.
  if (action === "get_call_transcript") {
    const orderId = String(body.order_id ?? "").trim();
    if (!uuidPattern.test(orderId)) return json({ error: "Invalid order ID" }, 422);
    const roleNames = (roles ?? []).map((r: { role: string }) => r.role);
    const elevated = roleNames.some((role: string) => role === "super_admin" || role === "admin");
    const employee = roleNames.includes("employee");
    const [{ data: order, error: orderError }, { data: employeeRow, error: employeeError }] = await Promise.all([
      admin.from("orders").select("id,status,assigned_to").eq("id", orderId).maybeSingle(),
      employee ? admin.from("employees").select("user_id").eq("user_id", authUserId).eq("is_active", true).maybeSingle()
        : Promise.resolve({ data: null, error: null }),
    ]);
    if (orderError || employeeError) return json({ error: "Could not verify order access" }, 500);
    if (!order) return json({ error: "Order not found" }, 404);
    const employeeCanRead = employee && !!employeeRow;
    if (!elevated && !employeeCanRead) return json({ error: "এই অর্ডারের Transcript দেখার অনুমতি নেই" }, 403);

    const { data: events, error: eventsError } = await admin.from("crisal_ai_call_events")
      .select("transcript_url,received_at")
      .eq("order_id", orderId).order("received_at", { ascending: false }).limit(10);
    if (eventsError) return json({ error: "Could not load transcript link" }, 500);
    const transcriptUrl = (events ?? []).map((row: any) => safeArtifactUrl(row.transcript_url)).find(Boolean);
    if (!transcriptUrl) return json({ error: "এই কলের Transcript URL পাওয়া যায়নি" }, 404);

    try {
      const response = await fetch(transcriptUrl, { signal: AbortSignal.timeout(12000) });
      if (!response.ok) return json({ error: "Crisal Transcript fetch failed (HTTP " + response.status + ")" }, 502);
      const declaredLength = Number(response.headers.get("content-length") || 0);
      if (declaredLength > 250000) return json({ error: "Transcript file is too large" }, 413);
      const transcriptContent = await response.text();
      if (!transcriptContent || transcriptContent.length > 250000) {
        return json({ error: transcriptContent ? "Transcript file is too large" : "Transcript is empty" }, transcriptContent ? 413 : 502);
      }
      return json({ ok: true, transcript_content: transcriptContent });
    } catch (error) {
      return json({ error: "Transcript আনতে সমস্যা হয়েছে: " + String(error).slice(0, 180) }, 502);
    }
  }

  if (action === "order_call_statuses") {
    // Any authenticated site account may read AI call status badges.
    // Visibility is global across CEO, admin, and every employee account;
    // it is intentionally independent of role, assignment, and active state.
    const ids = Array.isArray(body.order_ids)
      ? [...new Set(body.order_ids.filter((v): v is string => typeof v === "string" && uuidPattern.test(v)))]
      : [];
    if (!ids.length || ids.length > 100) return json({ error: "Invalid order IDs" }, 422);
    const [{ data: queueRows, error: queueError }, { data: events, error: eventsError }] = await Promise.all([
      admin.from("crisal_ai_call_queue").select("order_id,status,attempts,last_error").in("order_id", ids),
      admin.from("crisal_ai_call_events").select("order_id,post_call_status,call_disposition,outcome,error_reason,received_at")
        .in("order_id", ids).order("received_at", { ascending: false }),
    ]);
    if (queueError || eventsError) return json({ error: "Could not load call statuses" }, 500);
    const queueMap = new Map((queueRows ?? []).map((q: any) => [q.order_id, q]));
    const eventMap = new Map<string, any>();
    for (const event of events ?? []) if (event.order_id && !eventMap.has(event.order_id)) eventMap.set(event.order_id, event);
    return json({ ok: true, statuses: ids.map((id) => {
      const queue = queueMap.get(id) as any;
      const event = eventMap.get(id);
      return {
        order_id: id,
        queue_status: queue?.status ?? null,
        attempts: Number(queue?.attempts ?? 0),
        call_label: event?.post_call_status ?? event?.call_disposition ?? event?.outcome ?? null,
        call_disposition: event?.call_disposition ?? null,
        call_outcome: event?.outcome ?? null,
        error_reason: event?.error_reason ?? queue?.last_error ?? null,
      };
    }) });
  }

  if (!(roles ?? []).some((r: { role: string }) => r.role === "super_admin")) return json({ error: "CEO access required" }, 403);
  if (action === "reveal_api_token") {
    const { data: config, error } = await admin.from("crisal_ai_webhook_config")
      .select("api_token").eq("id", true).maybeSingle();
    if (error) return json({ error: "Could not load API token" }, 500);
    if (!config?.api_token) return json({ error: "API Token সংরক্ষিত নেই" }, 404);
    return json({ ok: true, api_token: config.api_token });
  }
  if (action === "get_config") {
    const { data: config, error } = await admin.from("crisal_ai_webhook_config")
      .select("webhook_token,api_token,auto_call_enabled,first_call_delay_minutes,max_attempts,retry_interval_minutes,courier_min_delivery_ratio,courier_min_parcel_count,calls_paused")
      .eq("id", true).maybeSingle();
    if (error || !config?.webhook_token) return json({ error: "Webhook is not configured" }, 500);
    return json({
      ok: true,
      webhook_url: supabaseUrl.replace(/\/$/, "") + "/functions/v1/crisal-ai-webhook?token=" + config.webhook_token,
      event: "order_confirmation.completed",
      has_api_token: Boolean(config.api_token),
      auto_call_enabled: config.auto_call_enabled,
      first_call_delay_minutes: config.first_call_delay_minutes,
      max_attempts: config.max_attempts,
      retry_interval_minutes: config.retry_interval_minutes,
      courier_min_delivery_ratio: config.courier_min_delivery_ratio ?? 80,
      courier_min_parcel_count: config.courier_min_parcel_count ?? 3,
      calls_paused: config.calls_paused === true,
    });
  }

  if (action === "resume_calls") {
    const { error: resumeError } = await admin.from("crisal_ai_webhook_config")
      .update({ calls_paused: false }).eq("id", true);
    if (resumeError) return json({ error: "Auto Call Pause খুলতে পারেনি" }, 500);
    return json({ ok: true, calls_paused: false, requeued: 0 });
  }

  if (action === "save_config") {
    const apiToken = typeof body.api_token === "string" ? body.api_token.trim() : "";
    const autoEnabled = body.auto_call_enabled === true;
    const delay = Number(body.first_call_delay_minutes);
    const attempts = Number(body.max_attempts);
    const retry = Number(body.retry_interval_minutes);
    const courierMinRatio = Number(body.courier_min_delivery_ratio ?? 80);
    const courierMinParcels = Number(body.courier_min_parcel_count ?? 3);
    const maxDbInteger = 2147483647;
    if (!Number.isSafeInteger(delay) || delay < 0 || delay > maxDbInteger ||
        !Number.isSafeInteger(attempts) || attempts < 1 || attempts > maxDbInteger ||
        !Number.isSafeInteger(retry) || retry < 1 || retry > maxDbInteger ||
        !Number.isSafeInteger(courierMinRatio) || courierMinRatio < 0 || courierMinRatio > 100 ||
        !Number.isSafeInteger(courierMinParcels) || courierMinParcels < 0 || courierMinParcels > maxDbInteger) {
      return json({ error: "Invalid call settings" }, 422);
    }
    const { data: current, error: readError } = await admin.from("crisal_ai_webhook_config")
      .select("api_token,auto_call_enabled").eq("id", true).maybeSingle();
    if (readError || !current) return json({ error: "Could not load current configuration" }, 500);
    if (autoEnabled && !(apiToken || current.api_token)) return json({ error: "API Token সংরক্ষণ না করে অটো কল চালু করা যাবে না" }, 422);
    const update: Record<string, unknown> = {
      auto_call_enabled: autoEnabled,
      first_call_delay_minutes: delay,
      max_attempts: attempts,
      retry_interval_minutes: retry,
      courier_min_delivery_ratio: courierMinRatio,
      courier_min_parcel_count: courierMinParcels,
      enabled_at: autoEnabled && !current.auto_call_enabled ? new Date().toISOString() : autoEnabled ? undefined : null,
    };
    if (apiToken) update.api_token = apiToken;
    const { error: saveError } = await admin.from("crisal_ai_webhook_config").update(update).eq("id", true);
    if (saveError) return json({ error: "Could not save configuration" }, 500);
    return json({ ok: true, has_api_token: Boolean(apiToken || current.api_token), auto_call_enabled: autoEnabled });
  }


  if (action === "list_orders") {
    const search = String(body.search ?? "").trim().slice(0, 80);
    // This tab is exclusively the active website order-confirmation queue.
    // Once an employee confirms an order and moves it to Main Orders (pending),
    // it must disappear from this list. Ignore imported/incomplete/manual orders.
    let orderQuery = admin.from("orders")
      .select("id,invoice_no,customer_name,customer_phone,customer_address,thana,district,total,created_at")
      .eq("source", "web")
      .eq("status", "web_pending")
      .eq("originated_from_import", false)
      .order("created_at", { ascending: false }).limit(200);
    if (search) orderQuery = orderQuery.ilike("invoice_no", "%" + search.replace(/[%_,]/g, "") + "%");
    const { data: orders, error: ordersError } = await orderQuery;
    if (ordersError) return json({ error: "Could not load web pending orders" }, 500);
    const ids = (orders ?? []).map((o: { id: string }) => o.id);
    if (!ids.length) return json({ ok: true, orders: [], total: 0 });
    const [{ data: queueRows, error: queueError }, { data: callEvents, error: eventsError }, { data: orderItems, error: itemsError }] = await Promise.all([
      admin.from("crisal_ai_call_queue").select("order_id,status,last_error").in("order_id", ids),
      admin.from("crisal_ai_call_events").select("order_id,post_call_status,call_disposition,outcome,error_reason,received_at")
        .in("order_id", ids).order("received_at", { ascending: false }),
      admin.from("order_items").select("id,order_id,product_id,product_name,quantity").in("order_id", ids),
    ]);
    // Order rows are the primary payload. Call metadata and product images are optional:
    // a failure in any auxiliary lookup must never prevent the Orders tab from opening.
    if (queueError) console.error("list_orders queue lookup failed", queueError);
    if (eventsError) console.error("list_orders call-events lookup failed", eventsError);
    if (itemsError) console.error("list_orders order-items lookup failed", itemsError);
    const safeItems = itemsError ? [] : (orderItems ?? []);
    const productIds = [...new Set(safeItems.map((item: any) => item.product_id).filter(Boolean))];
    const productNames = [...new Set(safeItems.map((item: any) => String(item.product_name ?? "").trim()).filter(Boolean))];
    const [byIdResult, byNameResult] = await Promise.all([
      productIds.length ? admin.from("products").select("id,name,images").in("id", productIds) : Promise.resolve({ data: [], error: null }),
      productNames.length ? admin.from("products").select("id,name,images").in("name", productNames) : Promise.resolve({ data: [], error: null }),
    ]);
    if (byIdResult.error) console.error("list_orders product-id image lookup failed", byIdResult.error);
    if (byNameResult.error) console.error("list_orders product-name image lookup failed", byNameResult.error);
    const imageFor = (product: any) => Array.isArray(product.images) ? product.images[0] ?? null : null;
    const imageByProduct = new Map(((byIdResult.error ? [] : byIdResult.data) ?? []).map((product: any) => [product.id, imageFor(product)]));
    const imageByName = new Map(((byNameResult.error ? [] : byNameResult.data) ?? []).map((product: any) => [String(product.name ?? "").trim().toLowerCase(), imageFor(product)]));
    const itemsByOrder = new Map<string, any[]>();
    for (const item of safeItems) {
      const rows = itemsByOrder.get(item.order_id) ?? [];
      const image = (item.product_id ? imageByProduct.get(item.product_id) : null)
        ?? imageByName.get(String(item.product_name ?? "").trim().toLowerCase())
        ?? null;
      rows.push({ product_name: item.product_name, quantity: item.quantity, image_url: image });
      itemsByOrder.set(item.order_id, rows);
    }
    const queueByOrder = new Map((queueError ? [] : (queueRows ?? [])).map((q: any) => [q.order_id, q]));
    const eventByOrder = new Map<string, any>();
    for (const event of (eventsError ? [] : (callEvents ?? []))) if (event.order_id && !eventByOrder.has(event.order_id)) eventByOrder.set(event.order_id, event);
    const result = (orders ?? []).map((order: any) => {
      const queue = queueByOrder.get(order.id) as any;
      const event = eventByOrder.get(order.id);
      return {
        ...order,
        items: itemsByOrder.get(order.id) ?? [],
        queue_status: queue?.status ?? null,
        call_label: event?.post_call_status ?? event?.call_disposition ?? event?.outcome ?? null,
        error_reason: event?.error_reason ?? queue?.last_error ?? null,
      };
    });
    return json({ ok: true, orders: result, total: result.length });
  }

  if (action === "queue_selected") {
    const ids = Array.isArray(body.order_ids)
      ? [...new Set(body.order_ids.filter((v): v is string => typeof v === "string" && uuidPattern.test(v)))]
      : [];
    if (!ids.length || ids.length > 200) return json({ error: "একবারে ১–২০০টি অর্ডার সিলেক্ট করুন" }, 422);
    const { data: config, error: configError } = await admin.from("crisal_ai_webhook_config")
      .select("auto_call_enabled,api_token,calls_paused").eq("id", true).maybeSingle();
    if (configError || !config) return json({ error: "Auto Call configuration unavailable" }, 500);
    if (config.calls_paused === true) return json({ error: "Crisal ব্যালেন্স-সেফটি Pause চালু আছে। ব্যালেন্স যাচাই করে CEO-কে আগে Pause খুলতে হবে।" }, 409);
    if (!config.api_token) return json({ error: "ম্যানুয়াল বা অটো কলের আগে API Token সংরক্ষণ করতে হবে" }, 409);
    // Revalidate every selected ID at call time; stale/non-web or already
    // confirmed orders must never be manually queued from this screen.
    const { data: eligible, error: eligibleError } = await admin.from("orders")
      .select("id,invoice_no")
      .in("id", ids)
      .eq("source", "web")
      .eq("status", "web_pending")
      .eq("originated_from_import", false);
    if (eligibleError) return json({ error: "Could not validate selected orders" }, 500);
    if (!eligible?.length) return json({ error: "সিলেক্ট করা অর্ডার পাওয়া যায়নি" }, 422);
    const rows = eligible.map((order: any) => ({
      order_id: order.id, invoice_no: order.invoice_no, status: "pending",
      attempts: 0, session_id: null, last_error: null, manual_override: true,
      next_attempt_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    }));
    const { data: inserted, error: insertError } = await admin.from("crisal_ai_call_queue")
      .upsert(rows, { onConflict: "order_id" }).select("id");
    if (insertError) return json({ error: "Could not queue selected orders" }, 500);
    return json({ ok: true, queued_count: inserted?.length ?? 0, eligible_count: eligible.length });
  }

  if (action === "list_events") {
    const search = String(body.search ?? "").trim().slice(0, 80);
    let query = admin.from("crisal_ai_call_events")
      .select("id,order_id,invoice_no,session_id,outcome,post_call_status,call_disposition,duration_sec,error_reason,received_at")
      .order("received_at", { ascending: false }).limit(100);
    if (search) query = query.ilike("invoice_no", "%" + search.replace(/[%_,]/g, "") + "%");
    const { data, error } = await query;
    if (error) return json({ error: "Could not load call results" }, 500);
    return json({ ok: true, events: data ?? [] });
  }
  return json({ error: "Unsupported action" }, 400);
});