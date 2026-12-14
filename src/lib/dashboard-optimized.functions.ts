import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { assertIsAdmin } from "@/lib/_admin-guard.server";
import { z } from "zod";
import { requireSupabaseAuth } from "@/lib/personal-supabase/auth-middleware";
import { supabaseAdmin } from "@/lib/personal-supabase/client.server";
import { isMassageOrder } from "@/lib/order-origin";

const RangeSchema = z.object({ from: z.string().datetime(), to: z.string().datetime(), accountKey: z.enum(["meta_ad_account", "meta_ad_account_2", "all"]).default("meta_ad_account"), forceRefresh: z.boolean().default(false) });
const empty = { total: 0, confirmed: 0, processing: 0, cancelled: 0 };

// Short-lived isolate cache for the expensive, range-based dashboard summary.
// Authorization still runs on every request before this cache is consulted.
// Keep the TTL short so operational order metrics remain fresh.
const DASHBOARD_SUMMARY_CACHE_TTL_MS = 20_000;
const dashboardSummaryCache = new Map<string, { expiresAt: number; value: any }>();
const dashboardSummaryInFlight = new Map<string, Promise<any>>();

async function getCachedDashboardSummary(db: any, from: string, to: string, forceRefresh = false) {
  if (forceRefresh) return await db.rpc("dashboard_egress_summary", { p_from: from, p_to: to });
  const key = `${from}|${to}`;
  const now = Date.now();
  const cached = dashboardSummaryCache.get(key);
  if (cached && cached.expiresAt > now) return cached.value;
  if (cached) dashboardSummaryCache.delete(key);

  const pending = dashboardSummaryInFlight.get(key);
  if (pending) return pending;

  const load = (async () => {
    const result = await db.rpc("dashboard_egress_summary", { p_from: from, p_to: to });
    if (!result?.error && result?.data != null) {
      dashboardSummaryCache.set(key, { expiresAt: Date.now() + DASHBOARD_SUMMARY_CACHE_TTL_MS, value: result });
      if (dashboardSummaryCache.size > 50) {
        for (const [cacheKey, entry] of dashboardSummaryCache) {
          if (entry.expiresAt <= Date.now()) dashboardSummaryCache.delete(cacheKey);
        }
        while (dashboardSummaryCache.size > 50) {
          const oldest = dashboardSummaryCache.keys().next().value as string | undefined;
          if (!oldest) break;
          dashboardSummaryCache.delete(oldest);
        }
      }
    }
    return result;
  })();

  dashboardSummaryInFlight.set(key, load);
  try {
    return await load;
  } finally {
    if (dashboardSummaryInFlight.get(key) === load) dashboardSummaryInFlight.delete(key);
  }
}

type MetaProfitConfig = {
  access_token?: string;
  ad_account_id?: string;
  account_name?: string;
  dollar_rate?: number | string;
  courier_cost_per_order?: number | string;
  return_rate?: number | string;
  cancel_rate?: number | string;
};

const bdDay = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka" }).format(new Date(iso));

async function fetchMetaSpendAsync(accountId: string, since: string, until: string, token: string) {
  const base = `https://graph.facebook.com/v23.0/act_${encodeURIComponent(accountId)}/insights`;
  const body = new URLSearchParams({
    fields: "spend",
    level: "account",
    time_range: JSON.stringify({ since, until }),
    access_token: token,
  });
  const createdResponse = await fetch(base, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body,
    signal: AbortSignal.timeout(15_000),
  });
  const created = await createdResponse.json().catch(() => ({}));
  if (!createdResponse.ok || created?.error || !created?.report_run_id) {
    const e = created?.error;
    throw new Error(e?.message ? `${e.message} [Meta ${e.code ?? "?"}${e.error_subcode != null ? `/${e.error_subcode}` : ""}; async report]` : `Meta async report could not start (HTTP ${createdResponse.status})`);
  }

  const reportId = String(created.report_run_id);
  let status = "";
  for (let attempt = 0; attempt < 10; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    const statusUrl = new URL(`https://graph.facebook.com/v23.0/${encodeURIComponent(reportId)}`);
    statusUrl.search = new URLSearchParams({
      fields: "async_status,async_percent_completion,error_code,error_subcode,error_message",
      access_token: token,
    }).toString();
    const statusResponse = await fetch(statusUrl.toString(), { signal: AbortSignal.timeout(10_000) });
    const report = await statusResponse.json().catch(() => ({}));
    if (!statusResponse.ok || report?.error) {
      const e = report?.error;
      throw new Error(e?.message ? `${e.message} [Meta ${e.code ?? "?"}${e.error_subcode != null ? `/${e.error_subcode}` : ""}]` : `Meta report status failed (HTTP ${statusResponse.status})`);
    }
    status = String(report?.async_status ?? "");
    if (status === "Job Completed") {
      const resultUrl = new URL(`https://graph.facebook.com/v23.0/${encodeURIComponent(reportId)}/insights`);
      resultUrl.search = new URLSearchParams({ fields: "spend", access_token: token }).toString();
      const resultResponse = await fetch(resultUrl.toString(), { signal: AbortSignal.timeout(12_000) });
      const result = await resultResponse.json().catch(() => ({}));
      if (!resultResponse.ok || result?.error) {
        const e = result?.error;
        throw new Error(e?.message ? `${e.message} [Meta ${e.code ?? "?"}${e.error_subcode != null ? `/${e.error_subcode}` : ""}]` : `Meta report result failed (HTTP ${resultResponse.status})`);
      }
      return Number(result?.data?.[0]?.spend ?? 0);
    }
    if (status === "Job Failed" || status === "Job Skipped") {
      throw new Error(report?.error_message || `Meta async report ${status} (code ${report?.error_code ?? "?"})`);
    }
  }
  throw new Error(`Meta async report still processing (${status || "unknown status"})`);
}

async function getMetaProfitData(from: string, to: string, refreshLive = true, accountKey: "meta_ad_account" | "meta_ad_account_2" | "all" = "meta_ad_account") {
  const defaults = {
    dollarRate: 122,
    courierCostPerOrder: 50,
    cancelRate: 20,
    adSpendUsd: 0,
    adSpendBdt: 0,
    connected: false,
    available: false,
    cached: false,
    accountName: "",
    error: null as string | null,
  };

  const db = supabaseAdmin as any;
  const accountKeys = accountKey === "all" ? ["meta_ad_account", "meta_ad_account_2"] : [accountKey];
  const { data: integrations, error } = await db
    .from("integrations")
    .select("name,config,is_active")
    .in("name", accountKeys);
  if (error) throw new Error(error.message);

  const byName = new Map((integrations ?? []).map((row: any) => [String(row.name), row]));
  const selected = accountKeys.map((key) => byName.get(key)).filter(Boolean) as any[];
  const primaryCfg = (selected[0]?.config ?? {}) as MetaProfitConfig;
  const dollarRate = Math.max(0, Number(primaryCfg.dollar_rate) || defaults.dollarRate);
  const courierCostPerOrder = Math.max(0, Number(primaryCfg.courier_cost_per_order) || defaults.courierCostPerOrder);
  const cancelRate = Math.min(100, Math.max(0, Number(primaryCfg.cancel_rate ?? primaryCfg.return_rate) || defaults.cancelRate));
  const accountName = accountKey === "all" ? "All ad account" : String(primaryCfg.account_name || (accountKey === "meta_ad_account" ? "Ad Account 1" : "Ad Account 2"));

  if (selected.length !== accountKeys.length || selected.some((row: any) => !row.is_active || !row.config?.access_token || !(row.config?.ad_account_id || row.config?.account_id))) {
    return {
      ...defaults, dollarRate, courierCostPerOrder, cancelRate, accountName,
      error: "নির্বাচিত Meta Ad Account সংযুক্ত ও Active থাকতে হবে",
    };
  }

  const since = bdDay(from);
  const until = bdDay(to);
  const timeRange = encodeURIComponent(JSON.stringify({ since, until }));
  const accountSpend = await Promise.all(selected.map(async (integration: any) => {
    const cfg = integration.config as MetaProfitConfig;
    const accountId = String(cfg.ad_account_id || cfg.account_id).replace(/^act_/, "").trim();
    const cacheKey = `meta_profit|${accountId}|${since}|${until}`;
    const base = `https://graph.facebook.com/v23.0/act_${encodeURIComponent(accountId)}`;
    const auth = `access_token=${encodeURIComponent(String(cfg.access_token).trim())}`;
    let lastError: Error | null = null;
    const dashboardCacheKey = `meta_dashboard|${accountId}|${since}|${until}`;
    const { data: cacheRows } = await db.from("meta_ads_cache")
      .select("cache_key,payload,fetched_at")
      .in("cache_key", [cacheKey, dashboardCacheKey]);
    const cached = (cacheRows ?? []).find((row: any) => row.cache_key === cacheKey) ?? null;
    const dashboardCached = (cacheRows ?? []).find((row: any) => row.cache_key === dashboardCacheKey) ?? null;
    const profitSnapshot = cached?.payload?.connected ? cached : dashboardCached?.payload?.connected ? dashboardCached : null;
    const profitSpendUsd = Number(profitSnapshot?.payload?.spendUsd ?? profitSnapshot?.payload?.spend);
    const fetchedAt = profitSnapshot?.fetched_at ? new Date(profitSnapshot.fetched_at).getTime() : 0;
    const cacheAge = Date.now() - fetchedAt;
    if (profitSnapshot?.payload?.connected && Number.isFinite(profitSpendUsd) &&
        Number.isFinite(cacheAge) && cacheAge >= 0 && cacheAge <= 90_000) {
      const rate = Math.max(0, Number(cfg.dollar_rate) || defaults.dollarRate);
      return { spend: profitSpendUsd, spendBdt: profitSpendUsd * rate, dollarRate: rate, cached: true, error: null as string | null };
    }
    if (!refreshLive) {
      if (profitSnapshot?.payload?.connected && Number.isFinite(profitSpendUsd) && cacheAge <= 30 * 60_000) {
        const rate = Math.max(0, Number(cfg.dollar_rate) || defaults.dollarRate);
        return { spend: profitSpendUsd, spendBdt: profitSpendUsd * rate, dollarRate: rate, cached: true, error: null as string | null };
      }
      const rate = Math.max(0, Number(cfg.dollar_rate) || defaults.dollarRate);
      return { spend: 0, spendBdt: 0, dollarRate: rate, cached: false, error: "Meta spend is refreshing" };
    }

    for (let attempt = 0; attempt < 3; attempt++) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 12_000);
      try {
        let response = await fetch(`${base}/insights?fields=spend&time_range=${timeRange}&level=account&${auth}`, { signal: controller.signal });
        let json = await response.json().catch(() => ({}));
        // Meta can incorrectly return HTTP 400 / 2/1504043 for a valid v23
        // Insights read. Retry the same exact range/fields on Graph v22.
        if ((!response.ok || json?.error) && Number(json?.error?.code) === 2 && Number(json?.error?.error_subcode) === 1504043) {
          const fallbackBase = base.replace("graph.facebook.com/v23.0/", "graph.facebook.com/v22.0/");
          if (fallbackBase !== base) {
            response = await fetch(`${fallbackBase}/insights?fields=spend&time_range=${timeRange}&level=account&${auth}`, { signal: controller.signal });
            json = await response.json().catch(() => ({}));
          }
        }
        if (!response.ok || json?.error) {
          const metaError = json?.error;
          const detail = metaError?.message || `Meta spend request failed (HTTP ${response.status})`;
          const code = metaError?.code != null ? ` [Meta ${metaError.code}${metaError.error_subcode != null ? `/${metaError.error_subcode}` : ""}]` : "";
          lastError = new Error(`${detail}${code}`);
          const retryable = response.status === 429 || response.status >= 500 || [1, 2, 4, 17, 32, 613].includes(Number(metaError?.code));
          if (!retryable || attempt === 2) break;
        } else {
          const spend = Number(json?.data?.[0]?.spend);
          if (!Number.isFinite(spend)) throw new Error("Meta returned an invalid spend value");
          try {
            await db.from("meta_ads_cache").upsert({
              cache_key: cacheKey,
              payload: { connected: true, spendUsd: spend, accountId, since, until },
              fetched_at: new Date().toISOString(),
            }, { onConflict: "cache_key" });
          } catch {
            // Cache persistence must never block live Meta spend.
          }
          const rate = Math.max(0, Number(cfg.dollar_rate) || defaults.dollarRate);
          return { spend, spendBdt: spend * rate, dollarRate: rate, cached: false, error: null as string | null };
        }
      } catch (e) {
        lastError = e instanceof Error ? e : new Error("Meta spend request failed");
        if (attempt === 2) break;
      } finally {
        clearTimeout(timeout);
      }
      await new Promise((resolve) => setTimeout(resolve, 500 * (attempt + 1)));
    }

    if (/1504043/.test(lastError?.message ?? "")) {
      try {
        const spend = await fetchMetaSpendAsync(accountId, since, until, String(cfg.access_token).trim());
        if (!Number.isFinite(spend)) throw new Error("Meta async report returned invalid spend");
        try {
          await db.from("meta_ads_cache").upsert({
            cache_key: cacheKey,
            payload: { connected: true, spendUsd: spend, accountId, since, until, source: "async_insights" },
            fetched_at: new Date().toISOString(),
          }, { onConflict: "cache_key" });
        } catch { /* Cache persistence is best-effort. */ }
        const rate = Math.max(0, Number(cfg.dollar_rate) || defaults.dollarRate);
        return { spend, spendBdt: spend * rate, dollarRate: rate, cached: false, error: null as string | null };
      } catch (asyncError) {
        lastError = new Error(`${lastError?.message || "Meta synchronous Insights failed"}; async fallback: ${asyncError instanceof Error ? asyncError.message : "failed"}`);
      }
    }

    if (profitSnapshot?.payload?.connected && Number.isFinite(profitSpendUsd) && Number.isFinite(cacheAge) && cacheAge <= 30 * 60_000) {
      const rate = Math.max(0, Number(cfg.dollar_rate) || defaults.dollarRate);
      return { spend: profitSpendUsd, spendBdt: profitSpendUsd * rate, dollarRate: rate, cached: true, error: null as string | null };
    }
    const rate = Math.max(0, Number(cfg.dollar_rate) || defaults.dollarRate);
    return { spend: 0, spendBdt: 0, dollarRate: rate, cached: false, error: lastError?.message || "Meta spend unavailable" };
  }));

  const failed = accountSpend.filter((item) => item.error);
  if (failed.length) {
    return {
      dollarRate, courierCostPerOrder, cancelRate,
      adSpendUsd: 0, adSpendBdt: 0, connected: true, available: false,
      cached: accountSpend.some((item) => item.cached), accountName,
      error: failed.map((item) => item.error).join(" · "),
    };
  }

  const adSpendUsd = accountSpend.reduce((sum, item) => sum + item.spend, 0);
  const adSpendBdt = accountSpend.reduce((sum, item) => sum + Number(item.spendBdt ?? item.spend * item.dollarRate), 0);
  const effectiveDollarRate = adSpendUsd > 0 ? adSpendBdt / adSpendUsd : dollarRate;
  return {
    dollarRate: effectiveDollarRate, courierCostPerOrder, cancelRate, adSpendUsd,
    adSpendBdt, connected: true, available: true,
    cached: accountSpend.some((item) => item.cached), accountName, error: null as string | null,
  };
}

export const getMetaProfitSnapshot = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ from: z.string().datetime(), to: z.string().datetime(), accountKey: z.enum(["meta_ad_account", "meta_ad_account_2", "all"]).default("meta_ad_account") }).parse(input))
  .handler(async ({ data, context }) => {
    const role = await supabaseAdmin.from("user_roles").select("role")
      .eq("user_id", context.userId).in("role", ["admin", "super_admin", "employee"]).limit(1);
    if (role.error) throw new Error(role.error.message);
    if (!role.data?.length) throw new Error("Unauthorized");
    return getMetaProfitData(data.from, data.to, true, data.accountKey);
  });

/**
 * Rebuild cancellation attribution from the persistent cancellation log.
 * The dashboard RPC can lag behind the live schema, so the dashboard reads
 * this append-only history directly and keeps confirmation numbers untouched.
 */
async function fetchAllActionEvents(db: any, action: string, from: string, to: string, actorId?: string) {
  const pageSize = 1000;
  const all: any[] = [];
  for (let offset = 0; ; offset += pageSize) {
    let query = db.from("order_action_events").select("order_id,actor_id,action,created_at")
      .eq("action", action).gte("created_at", from).lte("created_at", to)
      .order("created_at", { ascending: true }).range(offset, offset + pageSize - 1);
    if (actorId) query = query.eq("actor_id", actorId);
    const { data, error } = await query;
    if (error) throw new Error(error.message);
    all.push(...(data ?? []));
    if ((data ?? []).length < pageSize) break;
  }
  return all;
}

async function fetchRowsByIds(db: any, table: string, columns: string, ids: string[], idColumn = "id") {
  const chunkSize = 500;
  const all: any[] = [];
  for (let i = 0; i < ids.length; i += chunkSize) {
    const { data, error } = await db.from(table).select(columns).in(idColumn, ids.slice(i, i + chunkSize));
    if (error) throw new Error(error.message);
    all.push(...(data ?? []));
  }
  return all;
}

async function getLiveEmployeeCancellationPerformance(from: string, to: string, baseRows: any[]) {
  const db = supabaseAdmin as any;

  const [employeesR, divisionMembersR, processingR, confirmEvents] = await Promise.all([
    db.from("employees").select("user_id,name").eq("is_active", true),
    db.from("order_distribution_members").select("user_id,enabled").eq("enabled", true),
    db.from("orders").select("assigned_to").eq("source", "web").eq("status", "web_pending").eq("originated_from_import", false).not("assigned_to", "is", null),
    fetchAllActionEvents(db, "confirm", from, to),
  ]);

  if (employeesR.error) throw new Error(employeesR.error.message);
  if (processingR.error) throw new Error(processingR.error.message);
  if (divisionMembersR.error) throw new Error(divisionMembersR.error.message);
  const orderDivisionActiveIds = new Set(
    (divisionMembersR.data ?? []).map((row: any) => String(row?.user_id ?? "")).filter(Boolean)
  );

  // Build confirmation metrics directly from the persistent action log.
  // This is the source of truth for Web Confirm / Incomplete Confirm.
  const confirmIds = Array.from(new Set(
    confirmEvents.map((e: any) => String(e?.order_id ?? "")).filter(Boolean)
  ));

  const confirmOrderRows = confirmIds.length
    ? await fetchRowsByIds(db, "orders", "id,source,originated_from_import,notes", confirmIds)
    : [];
  const confirmSourceByOrder = new Map<string, string>(
    confirmOrderRows.map((row: any) => [String(row.id), isMassageOrder(row) ? "__import__" : String(row.source ?? "").toLowerCase()])
  );

  // Imported/deleted orders can still have confirmation events. Fill missing
  // sources from deleted_orders without making cancellation data a dependency.
  const missingConfirmIds = confirmIds.filter((id) => !confirmSourceByOrder.has(id));
  if (missingConfirmIds.length) {
    const deletedConfirmRows = await fetchRowsByIds(db, "deleted_orders", "id,order_data", missingConfirmIds);
    for (const row of deletedConfirmRows) {
        const data = row?.order_data && typeof row.order_data === "object" ? row.order_data : {};
        confirmSourceByOrder.set(String(row.id), isMassageOrder(data) ? "__import__" : String(data?.source ?? "").toLowerCase());
      }
    }

  // Live Processing is a current operational metric, not an employee-permission metric.
  // Build it from every assigned web_pending order so every employee row receives
  // its own real-time count, regardless of that employee's dashboard permissions.
  const liveProcessingByEmployee = new Map<string, number>();
  for (const order of processingR.data ?? []) {
    const id = String(order?.assigned_to ?? "");
    if (!id) continue;
    liveProcessingByEmployee.set(id, (liveProcessingByEmployee.get(id) ?? 0) + 1);
  }

  const rows = new Map<string, any>();
  for (const row of baseRows) {
    const id = String(row?.user_id ?? "");
    if (!id) continue;
    rows.set(id, {
      ...row,
      confirmed: 0,
      web_confirmed: 0,
      incomplete_confirmed: 0,
      cancelled: 0,
      incomplete_cancelled: 0,
      massage_confirmed: 0,
      massage_cancelled: 0,
      total: 0,
      live_processing: liveProcessingByEmployee.get(id) ?? 0,
      order_division_active: orderDivisionActiveIds.has(id),
    });
  }

  for (const employee of employeesR.data ?? []) {
    const id = String(employee?.user_id ?? "");
    if (!id) continue;
    if (!rows.has(id)) {
      rows.set(id, {
        user_id: id,
        name: employee?.name ?? "Unknown",
        confirmed: 0,
        web_confirmed: 0,
        incomplete_confirmed: 0,
        cancelled: 0,
        incomplete_cancelled: 0,
        massage_confirmed: 0,
        massage_cancelled: 0,
        total: 0,
        live_processing: liveProcessingByEmployee.get(id) ?? 0,
        order_division_active: orderDivisionActiveIds.has(id),
      });
    } else {
      rows.get(id).name = employee?.name ?? rows.get(id).name;
    }
  }

  for (const event of confirmEvents) {
    const actor = String(event?.actor_id ?? "");
    const orderId = String(event?.order_id ?? "");
    if (!actor || !orderId) continue;

    const target = rows.get(actor);
    if (!target) continue;

    const source = confirmSourceByOrder.get(orderId) ?? "";
    if (source === "web") target.web_confirmed += 1;
    else if (source === "incomplete") target.incomplete_confirmed += 1;
    else if (source === "__import__") target.massage_confirmed += 1;
  }

  // Cancellation metrics are supplementary and must never be allowed to
  // wipe/zero the real confirmation metrics if their history is unavailable.
  try {
    const cancelEvents = await fetchAllActionEvents(db, "cancel", from, to);
    if (cancelEvents) {
      const cancelIds = Array.from(new Set(
        cancelEvents.map((e: any) => String(e?.order_id ?? "")).filter(Boolean)
      ));

      const [ordersRows, deletedRows, cancelHistoryRows] = await Promise.all([
        cancelIds.length ? fetchRowsByIds(db, "orders", "id,source,originated_from_import,notes", cancelIds) : Promise.resolve([]),
        cancelIds.length ? fetchRowsByIds(db, "deleted_orders", "id,order_data", cancelIds) : Promise.resolve([]),
        cancelIds.length ? fetchRowsByIds(db, "order_cancellation_history", "order_id,source,cancelled_at", cancelIds, "order_id") : Promise.resolve([]),
      ]);

      const sourceByOrder = new Map<string, string>();
      for (const row of ordersRows) sourceByOrder.set(String(row.id), isMassageOrder(row) ? "__import__" : String(row.source ?? "").toLowerCase());
      for (const row of deletedRows) {
        if (!sourceByOrder.has(String(row.id))) {
          const data = row?.order_data && typeof row.order_data === "object" ? row.order_data : {};
          sourceByOrder.set(String(row.id), isMassageOrder(data) ? "__import__" : String(data?.source ?? "").toLowerCase());
        }
      }
      const cancelSourceByOrder = new Map<string, string>();
      for (const row of cancelHistoryRows) cancelSourceByOrder.set(String(row.order_id), String(row.source ?? "").toLowerCase());

      for (const event of cancelEvents) {
        const actor = String(event?.actor_id ?? "");
        const orderId = String(event?.order_id ?? "");
        const target = rows.get(actor);
        if (!target || !orderId) continue;

        // Massage/import origin is authoritative. Do not let an older
        // cancellation-history source ("web") hide a massage cancellation.
        const orderSource = sourceByOrder.get(orderId) ?? "";
        if (orderSource === "__import__") {
          target.massage_cancelled += 1;
          continue;
        }

        const source = cancelSourceByOrder.get(orderId) ?? orderSource;
        if (source === "incomplete") target.incomplete_cancelled += 1;
        else if (source === "web") target.cancelled += 1;
      }
    }
  } catch {
    // Keep real confirmation metrics even if cancellation history is unavailable.
  }

  for (const row of rows.values()) {
    row.confirmed =
      Number(row.web_confirmed ?? 0) +
      Number(row.incomplete_confirmed ?? 0) +
      Number(row.massage_confirmed ?? 0);
    row.total = row.confirmed + Number(row.cancelled ?? 0) + Number(row.incomplete_cancelled ?? 0);
  }

  return Array.from(rows.values()).sort((a, b) =>
    Number(b.confirmed ?? 0) - Number(a.confirmed ?? 0) ||
    ((Number(b.cancelled ?? 0) + Number(b.incomplete_cancelled ?? 0)) -
      (Number(a.cancelled ?? 0) + Number(a.incomplete_cancelled ?? 0)))
  );
}

const EmployeeMetricSchema = z.object({
  userId: z.string().uuid(),
  metric: z.enum(["web_confirm", "incomplete_confirm", "massage_confirm", "web_cancel", "incomplete_cancel", "massage_cancel", "live_processing"]),
  from: z.string().datetime(),
  to: z.string().datetime(),
});

const EmployeeMetricStatusSchema = z.object({
  orderIds: z.array(z.string().uuid()).min(1).max(200),
  status: z.enum(["web_pending", "pending", "rts", "shipped", "delivered", "pending_return", "returned", "partial", "cancelled", "hold"]),
});

export const getEmployeeMetricOrders = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => EmployeeMetricSchema.parse(input))
  .handler(async ({ data, context }) => {
    await assertIsAdmin(context.userId);

    const db = supabaseAdmin as any;
    if (data.metric === "live_processing") {
      const { data: processingOrders, error: processingError } = await db
        .from("orders")
        .select("id,source,originated_from_import,notes,invoice_no,customer_name,customer_phone,total,status,created_at,updated_at")
        .eq("assigned_to", data.userId)
        .eq("status", "web_pending")
        .order("updated_at", { ascending: false });
      if (processingError) throw new Error(processingError.message);
      return (processingOrders ?? []).map((o: any) => ({ ...o, archived: false }));
    }
    const action = data.metric === "web_confirm" || data.metric === "incomplete_confirm" || data.metric === "massage_confirm" ? "confirm" : "cancel";
    const events = await fetchAllActionEvents(db, action, data.from, data.to, data.userId);

    const eventIds = Array.from(new Set((events ?? []).map((e: any) => String(e.order_id ?? "")).filter(Boolean)));
    if (!eventIds.length) return [];

    const historyRows = data.metric === "web_cancel" || data.metric === "incomplete_cancel" || data.metric === "massage_cancel"
      ? await fetchRowsByIds(db, "order_cancellation_history", "order_id,source,cancelled_at", eventIds, "order_id")
      : [];

    const sourceByOrder = new Map<string, string>(historyRows.map((h: any) => [String(h.order_id), String(h.source ?? "").toLowerCase()]));
    for (const id of eventIds) {
      if (!sourceByOrder.has(id)) sourceByOrder.set(id, "");
    }
    if (data.metric === "massage_cancel") {
      const cancelOrders = await fetchRowsByIds(db, "orders", "id,source,originated_from_import,notes", eventIds);
      for (const o of cancelOrders) {
        if (isMassageOrder(o)) sourceByOrder.set(String(o.id), "massage");
      }
      const deletedCancelOrders = await fetchRowsByIds(db, "deleted_orders", "id,order_data", eventIds);
      for (const o of deletedCancelOrders) {
        if (isMassageOrder(o?.order_data)) sourceByOrder.set(String(o.id), "massage");
      }
    }
    const ids = data.metric === "web_cancel" || data.metric === "incomplete_cancel" || data.metric === "massage_cancel"
      ? eventIds.filter((id) => {
          const source = sourceByOrder.get(id);
          if (data.metric === "massage_cancel") return source === "massage";
          return source === (data.metric === "incomplete_cancel" ? "incomplete" : "web");
        })
      : eventIds;

    if (!ids.length) return [];

    const [ordersRows, deletedRows] = await Promise.all([
      fetchRowsByIds(db, "orders", "id,source,originated_from_import,notes,invoice_no,customer_name,customer_phone,total,status,created_at,updated_at", ids),
      fetchRowsByIds(db, "deleted_orders", "id,order_data,invoice_no,customer_name,customer_phone,total,original_status,original_created_at,deleted_at", ids),
    ]);

    const byId = new Map<string, any>();
    for (const o of ordersR.data ?? []) byId.set(String(o.id), { ...o, archived: false });
    for (const o of deletedR.data ?? []) {
      if (!byId.has(String(o.id))) {
        byId.set(String(o.id), {
          id: o.id,
          invoice_no: o.invoice_no,
          customer_name: o.customer_name,
          customer_phone: o.customer_phone,
          total: o.total,
          status: o.original_status,
          created_at: o.original_created_at,
          updated_at: o.deleted_at,
          archived: true,
        });
      }
    }

    const filteredIds = (data.metric === "web_confirm" || data.metric === "incomplete_confirm" || data.metric === "massage_confirm")
      ? eventIds.filter((id) => {
          const live = ordersRows.find((o: any) => String(o.id) === id);
          const archived = deletedRows.find((o: any) => String(o.id) === id);
          const source = isMassageOrder(live ?? archived?.order_data) ? "__import__" : String(live?.source ?? archived?.order_data?.source ?? "").toLowerCase();
          if (data.metric === "massage_confirm") return isMassageOrder(live ?? archived?.order_data);
          return source === (data.metric === "incomplete_confirm" ? "incomplete" : "web");
        })
      : ids;

    return eventIds
      .filter((id) => filteredIds.includes(id))
      .map((id) => byId.get(id))
      .filter(Boolean);
  });

export const bulkUpdateEmployeeMetricOrders = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => EmployeeMetricStatusSchema.parse(input))
  .handler(async ({ data, context }) => {
    const role = await supabaseAdmin
      .from("user_roles")
      .select("role")
      .eq("user_id", context.userId)
      .in("role", ["admin", "super_admin", "employee"])
      .limit(1);
    if (role.error) throw new Error(role.error.message);
    const roles = (role.data ?? []).map((r: any) => String(r.role));
    const isAdminRole = roles.includes("admin") || roles.includes("super_admin");
    if (!isAdminRole) throw new Error("Forbidden");

    const db = supabaseAdmin as any;
    const { data: existing, error: existingError } = await db
      .from("orders")
      .select("id")
      .in("id", data.orderIds);
    if (existingError) throw new Error(existingError.message);

    const existingIds = new Set((existing ?? []).map((o: any) => String(o.id)));
    const archivedIds = data.orderIds.filter((id) => !existingIds.has(id));

    if (archivedIds.length) {
      for (const id of archivedIds) {
        const { error } = await db.rpc("restore_deleted_order", { p_id: id, p_status: data.status });
        if (error) throw new Error(error.message);
      }
    }

    const liveIds = data.orderIds.filter((id) => existingIds.has(id));
    if (liveIds.length) {
      const { error } = await db.from("orders").update({ status: data.status, updated_at: new Date().toISOString() }).in("id", liveIds);
      if (error) throw new Error(error.message);
    }

    return { updated: data.orderIds.length };
  });

export const getEmployeeLiveProcessingCounts = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const role = await supabaseAdmin
      .from("user_roles")
      .select("role")
      .eq("user_id", context.userId)
      .in("role", ["admin", "super_admin", "employee"])
      .limit(1);
    if (role.error) throw new Error(role.error.message);
    if (!role.data?.length) throw new Error("Unauthorized");

    // The caller's JWT is forwarded to Supabase, so direct table reads are
    // intentionally restricted by RLS to that employee's own web_pending rows.
    // Use the narrowly-scoped RPC, which validates the caller's dashboard
    // permission and returns aggregate counts only (never order/customer data).
    const { data, error } = await (supabaseAdmin as any).rpc("get_employee_live_processing_counts");
    if (error) throw new Error(error.message);
    return (data ?? []).map((row: any) => ({
      user_id: String(row.user_id),
      name: row.name ?? "Unknown",
      live_processing: Number(row.live_processing ?? 0),
    }));
  });

export const getWebProcessingOrderCount = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const role = await supabaseAdmin
      .from("user_roles")
      .select("role")
      .eq("user_id", context.userId)
      .in("role", ["admin", "super_admin", "employee"])
      .limit(1);
    if (role.error) throw new Error(role.error.message);
    if (!role.data?.length) throw new Error("Unauthorized");

    // Total Processing must match the live Order List Processing queue.
    // Count every order currently in web_pending, regardless of source/import origin.
    const { count, error } = await supabaseAdmin
      .from("orders")
      .select("id", { count: "exact", head: true })
      .eq("status", "web_pending");
    if (error) throw new Error(error.message);
    return Number(count ?? 0);
  });

export const getTodayImportedOrderSummary = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const role = await supabaseAdmin.from("user_roles").select("role")
      .eq("user_id", context.userId).in("role", ["admin", "super_admin", "employee"]).limit(1);
    if (role.error) throw new Error(role.error.message);
    if (!role.data?.length) throw new Error("Unauthorized");

    // Exact count-only query avoids PostgREST row limits and never relies on
    // fetching order IDs just to calculate the daily import total.
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: "Asia/Dhaka", year: "numeric", month: "2-digit", day: "2-digit",
    }).formatToParts(new Date());
    const part = (type: string) => parts.find((item) => item.type === type)?.value ?? "";
    const today = `${part("year")}-${part("month")}-${part("day")}`;
    const [year, month, day] = today.split("-").map(Number);
    const tomorrow = new Date(Date.UTC(year, month - 1, day + 1)).toISOString().slice(0, 10);
    const from = new Date(`${today}T00:00:00+06:00`).toISOString();
    const to = new Date(`${tomorrow}T00:00:00+06:00`).toISOString();
    const db = supabaseAdmin as any;
    const { count, error } = await db.from("order_import_events")
      .select("order_id", { count: "exact", head: true })
      .gte("imported_at", from).lt("imported_at", to);
    if (error) throw new Error(error.message);
    const total = Number(count ?? 0);

    // Optional status breakdown must never suppress the authoritative total.
    let confirmed = 0, processing = 0, cancelled = 0;
    try {
      const { data: events } = await db.from("order_import_events")
        .select("order_id").gte("imported_at", from).lt("imported_at", to);
      const ids = (events ?? []).map((event: any) => String(event.order_id)).filter(Boolean);
      if (ids.length) {
        const [live, archived] = await Promise.all([
          db.from("orders").select("id,status").in("id", ids),
          db.from("deleted_orders").select("id,original_status").in("id", ids),
        ]);
        const statuses = new Map<string, string>();
        for (const row of live.data ?? []) statuses.set(String(row.id), String(row.status ?? ""));
        for (const row of archived.data ?? []) if (!statuses.has(String(row.id))) statuses.set(String(row.id), String(row.original_status ?? ""));
        for (const status of statuses.values()) {
          if (status === "web_pending") processing++;
          else if (status === "cancelled") cancelled++;
          else confirmed++;
        }
      }
    } catch { /* Keep total even if status breakdown is temporarily unavailable. */ }
    return { total, confirmed, processing, cancelled };
  });



const TrendRangeSchema = z.object({ from: z.string().datetime(), to: z.string().datetime() });
const TREND_CACHE_TTL_MS = 300_000;
type TrendEdgeCache = {
  match(request: Request): Promise<Response | undefined>;
  put(request: Request, response: Response): Promise<void>;
};
const trendResultCache = new Map<string, { expiresAt: number; value: Array<{ day: string; orders: number; sales: number }> }>();
const trendResultInFlight = new Map<string, Promise<Array<{ day: string; orders: number; sales: number }>>>();

function trendEdgeCacheKey(from: string, to: string): Request | null {
  try {
    const request = getRequest();
    if (!request?.url) return null;
    const url = new URL("/__oronno_edge_cache/business-performance-trend?v=1", request.url);
    url.searchParams.set("from", from);
    url.searchParams.set("to", to);
    return new Request(url.toString(), { method: "GET" });
  } catch {
    return null;
  }
}


export const getBusinessPerformanceTrend = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => TrendRangeSchema.parse(input))
  .handler(async ({ data, context }) => {
    const role = await supabaseAdmin.from("user_roles").select("role").eq("user_id", context.userId).in("role", ["admin", "super_admin", "employee"]).limit(1);
    if (role.error) throw new Error(role.error.message);
    if (!role.data?.length) throw new Error("Unauthorized");
    const cacheKey = `${data.from}|${data.to}`;
    const now = Date.now();
    const local = trendResultCache.get(cacheKey);
    if (local && local.expiresAt > now) return local.value;
    if (local) trendResultCache.delete(cacheKey);

    const pending = trendResultInFlight.get(cacheKey);
    if (pending) return pending;

    const load = (async () => {
      const edgeCache = (globalThis as typeof globalThis & { caches?: { default?: TrendEdgeCache } }).caches?.default;
      const edgeKey = trendEdgeCacheKey(data.from, data.to);
      if (edgeCache && edgeKey) {
        try {
          const hit = await edgeCache.match(edgeKey);
          if (hit) {
            const value = await hit.json() as Array<{ day: string; orders: number; sales: number }>;
            if (Array.isArray(value)) {
              trendResultCache.set(cacheKey, { expiresAt: Date.now() + TREND_CACHE_TTL_MS, value });
              return value;
            }
          }
        } catch {
          // Cache is an optimization only; calculate from the database below.
        }
      }

          const db = supabaseAdmin as any;
          // Aggregate confirmed live + archived orders inside Postgres. Returning
          // one compact row per Dhaka day avoids paging thousands of full orders
          // through PostgREST on every dashboard refresh.
          const { data: trendRows, error: trendError } = await db.rpc("dashboard_business_performance_trend", {
            p_from: data.from,
            p_to: data.to,
          });
          if (trendError) throw new Error(trendError.message);

          const byDay = new Map<string, { orders: number; sales: number }>();
          for (const row of trendRows ?? []) {
            byDay.set(String(row.day), {
              orders: Number(row.orders ?? 0),
              sales: Number(row.sales ?? 0),
            });
          }
          const startDay = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka" }).format(new Date(data.from));
          const endDay = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka" }).format(new Date(data.to));
          const [sy, sm, sd] = startDay.split("-").map(Number);
          const [ey, em, ed] = endDay.split("-").map(Number);
          const cursor = new Date(Date.UTC(sy, sm - 1, sd));
          const end = Date.UTC(ey, em - 1, ed);
          const output: Array<{ day: string; orders: number; sales: number }> = [];
          while (cursor.getTime() <= end) {
            const day = cursor.toISOString().slice(0, 10);
            const value = byDay.get(day) ?? { orders: 0, sales: 0 };
            output.push({ day, orders: value.orders, sales: Math.round(value.sales * 100) / 100 });
            cursor.setUTCDate(cursor.getUTCDate() + 1);
          }
      trendResultCache.set(cacheKey, { expiresAt: Date.now() + TREND_CACHE_TTL_MS, value: output });
      if (trendResultCache.size > 100) {
        for (const [key, entry] of trendResultCache) {
          if (entry.expiresAt <= Date.now()) trendResultCache.delete(key);
        }
        while (trendResultCache.size > 100) {
          const oldest = trendResultCache.keys().next().value as string | undefined;
          if (!oldest) break;
          trendResultCache.delete(oldest);
        }
      }
      if (edgeCache && edgeKey) {
        try {
          await edgeCache.put(edgeKey, new Response(JSON.stringify(output), {
            headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=300" },
          }));
        } catch {
          // Edge cache failures must never affect dashboard reporting.
        }
      }
      return output;
    })();

    trendResultInFlight.set(cacheKey, load);
    try {
      return await load;
    } finally {
      if (trendResultInFlight.get(cacheKey) === load) trendResultInFlight.delete(cacheKey);
    }
  });

export const getEmployeeMonthlyBonusProgress = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const db = supabaseAdmin as any;
    const r = await db.rpc("employee_monthly_bonus_progress");
    if (r.error) throw new Error(r.error.message);
    const row = Array.isArray(r.data) ? r.data[0] : r.data;
    if (!row) return { visible: false };
    return {
      visible: true,
      employeeName: row.employee_name ?? "আপনি",
      confirmed: Number(row.confirmed ?? 0),
      delivered: Number(row.delivered ?? 0),
      cancelled: Number(row.cancelled ?? 0),
      pending: Number(row.pending ?? 0),
      target: Number(row.target ?? 300),
    };
  });

type DashboardReportEdgeCache = { match(request: Request): Promise<Response | undefined>; put(request: Request, response: Response): Promise<void> };
function dashboardReportEdgeCacheKey(from: string, to: string, accountKey: string): Request | null {
  try { const request=getRequest(); if(!request?.url)return null; const url=new URL("/__oronno_edge_cache/admin-dashboard-report?v=1",request.url); url.searchParams.set("from",from);url.searchParams.set("to",to);url.searchParams.set("account",accountKey);return new Request(url.toString(),{method:"GET"}); } catch { return null; }
}
export const getOptimizedDashboardReport = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => RangeSchema.parse(input))
  .handler(async ({ data, context }) => {
    const role = await supabaseAdmin.from("user_roles").select("role").eq("user_id", context.userId).in("role", ["admin", "super_admin", "employee"]).limit(1);
    if (role.error) throw new Error(role.error.message);
    if (!role.data?.length) throw new Error("Unauthorized");

    // Authorization runs before the shared short-lived aggregate cache.
    const edgeCache=(globalThis as typeof globalThis & {caches?:{default?:DashboardReportEdgeCache}}).caches?.default;
    const edgeKey=dashboardReportEdgeCacheKey(data.from,data.to,data.accountKey);
    if(edgeCache&&edgeKey&&!data.forceRefresh){try{const hit=await edgeCache.match(edgeKey);if(hit){const cached=await hit.json();if(cached&&typeof cached==="object")return cached;}}catch{}}

    const db = supabaseAdmin as any;

    // Dashboard must render even when one auxiliary metric is temporarily
    // unavailable. The summary RPC is the primary data source; confirmed
    // count and Meta spend are allowed to fail independently.
    const [summaryR, confirmedCountR, metaProfitR] = await Promise.allSettled([
      getCachedDashboardSummary(db, data.from, data.to, data.forceRefresh),
      db.rpc("dashboard_confirmed_order_count", { p_from: data.from, p_to: data.to }),
      getMetaProfitData(data.from, data.to, false, data.accountKey),
    ]);

    const summaryResult = summaryR.status === "fulfilled" ? summaryR.value : null;
    const confirmedResult = confirmedCountR.status === "fulfilled" ? confirmedCountR.value : null;
    const fallbackMeta = {
      dollarRate: 122,
      courierCostPerOrder: 50,
      cancelRate: 20,
      adSpendUsd: 0,
      adSpendBdt: 0,
      connected: false,
      available: false,
      accountName: "",
      error: metaProfitR.status === "rejected"
        ? (metaProfitR.reason instanceof Error ? metaProfitR.reason.message : "Meta spend unavailable")
        : null,
    };
    const metaProfit = metaProfitR.status === "fulfilled" ? metaProfitR.value : fallbackMeta;

    // Keep the dashboard usable even if the summary RPC has a transient
    // failure. Never replace a successful summary with an empty response.
    if (summaryResult?.error) {
      throw new Error(summaryResult.error.message);
    }
    const s: any = summaryResult?.data ?? {};
    const confirmedRpcValue = confirmedResult && !confirmedResult.error
      ? Number(confirmedResult.data ?? 0)
      : null;
    const real = s.real ?? { ...empty, created: 0, revenue: 0, allRevenue: 0, approved: 0, pending: 0 };
    const webRaw = s.webOrders ?? empty;
    // Web Orders → Processing = selected range web orders minus confirmed and cancelled.
    const web = {
      ...webRaw,
      processing: Math.max(0, Number(webRaw.total ?? 0) - Number(webRaw.confirmed ?? 0) - Number(webRaw.cancelled ?? 0)),
    };
    const incomplete = s.incompleteOrders ?? { ...empty, active: 0 };
    const daily = Array.isArray(s.daily) ? s.daily : [];
    const hourlyRaw = Array.isArray(s.hourly) ? s.hourly : [];
    const bestSelling = Array.isArray(s.bestSelling) ? s.bestSelling : [];
    const sourceBreakdown = Array.isArray(s.sourceBreakdown) ? s.sourceBreakdown : [];
    let employeePerformance = Array.isArray(s.employeePerformance) ? s.employeePerformance : [];

    // Employee analytics is supplementary: never block the whole dashboard if
    // its audit/history tables are temporarily unavailable.
    try {
      employeePerformance = await getLiveEmployeeCancellationPerformance(data.from, data.to, employeePerformance);
    } catch {
      // Keep the RPC-provided employee data so the rest of the dashboard still loads.
    }

    const [productsR, customersR, todayVisitorsR] = await Promise.all([
      supabaseAdmin.from("products").select("id,name,stock,is_active,cost").eq("is_active", true).order("stock", { ascending: true }).limit(100),
      supabaseAdmin.from("profiles").select("id", { count: "exact", head: true }),
      supabaseAdmin
        .from("site_visitors")
        .select("id", { count: "exact", head: true })
        .gte("last_seen", new Date(new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Dhaka" }) + "T00:00:00+06:00").toISOString())
        .or("path.eq./,path.like./landing/*"),
    ]);
    // These cards are independent from the sales report. A temporary failure
    // in one auxiliary table must not blank the entire dashboard.
    const products = productsR.error ? [] : (productsR.data ?? []);
    const lowStock = products.filter((p: any) => Number(p.stock ?? 0) <= 5).slice(0, 10).map((p: any) => ({ id: p.id, name: p.name, stock: p.stock ?? 0 }));
    const stockSummary = {
      total: products.length,
      low: products.filter((p: any) => Number(p.stock ?? 0) > 0 && Number(p.stock ?? 0) <= 5).length,
      out: products.filter((p: any) => Number(p.stock ?? 0) <= 0).length,
    };
    const hourly = Array.from({ length: 24 }, (_, hour) => ({
      hour,
      label: `${hour === 0 ? 12 : hour > 12 ? hour - 12 : hour}${hour < 12 ? "AM" : "PM"}`,
      orders: 0,
    }));
    for (const d of hourlyRaw) {
      const hour = Number(d.hour);
      if (hour >= 0 && hour < 24) hourly[hour].orders = Number(d.orders ?? 0);
    }

    const grossSales = Number(s.profit?.grossSales ?? real.revenue ?? 0);
    const productCost = Number(s.profit?.productCost ?? 0);
    const confirmedOrders = confirmedRpcValue ?? Number(real.approved ?? real.confirmed ?? 0);
    const courierCost = confirmedOrders * metaProfit.courierCostPerOrder;
    const cancellationAdjustment = grossSales * (metaProfit.cancelRate / 100);
    const adSpendAvailable = metaProfit.available !== false;
    const netProfit = adSpendAvailable ? grossSales - productCost - metaProfit.adSpendBdt - courierCost - cancellationAdjustment : null;
    const netProfitMargin = grossSales > 0 && netProfit != null ? (netProfit / grossSales) * 100 : null;

    const report = {
      real: { ...real, total: Number(real.total ?? real.created ?? 0), approved: confirmedOrders },
      webOrders: web,
      incompleteOrders: incomplete,
      profit: {
        grossSales,
        productCost,
        adSpendUsd: metaProfit.adSpendUsd,
        adSpendBdt: metaProfit.adSpendBdt,
        dollarRate: metaProfit.dollarRate,
        confirmedOrders,
        courierCost,
        courierCostPerOrder: metaProfit.courierCostPerOrder,
        cancelRate: metaProfit.cancelRate,
        cancellationAdjustment,
        netProfit,
        netProfitMargin,
        connected: metaProfit.connected,
        adSpendAvailable,
        cached: metaProfit.cached,
        accountName: metaProfit.accountName,
        error: metaProfit.error,
      },
      sourceBreakdown,
      daily,
      hourly,
      earnings: [],
      bestSelling,
      lowStock,
      stockSummary,
      todayVisitors: Number(todayVisitorsR.error ? 0 : todayVisitorsR.count ?? 0),
      employeePerformance,
      customerCount: Number(customersR.error ? 0 : customersR.count ?? 0),
    };
    if(edgeCache&&edgeKey&&!data.forceRefresh){try{await edgeCache.put(edgeKey,new Response(JSON.stringify(report),{headers:{"Content-Type":"application/json","Cache-Control":"public, max-age=15"}}));}catch{}}
    return report;
  });
