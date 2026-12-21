import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.57.4";

type CourierStat = { name: string; total: number; success: number; cancelled: number };
type JsonRecord = Record<string, unknown>;
type HistoryResult = { configured: boolean; stats: CourierStat[]; overall?: CourierStat; error: string | null; stale?: boolean; source?: string };
type PersistentHit = { result: HistoryResult; fresh: boolean; fetchedAtMs: number };

const SUCCESS_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const FAILURE_CACHE_TTL_MS = 20 * 1000;
const STALE_CACHE_TTL_MS = 30 * 60 * 1000;
const AUTHZ_CACHE_TTL_MS = 5 * 60 * 1000;
const CONFIG_CACHE_TTL_MS = 5 * 60 * 1000;
const GLOBAL_PROVIDER_GAP_MS = 120;
const HOORIN_TIMEOUT_MS = 7_000;
const HOORIN_ENDPOINT = "https://plugin.hoorin.com/courier/api/v1/search";
const MAX_CACHE_ENTRIES = 3000;

const historyCache = new Map<string, { expiresAt: number; result: HistoryResult }>();
const inFlight = new Map<string, Promise<HistoryResult>>();
const persistentReadCache = new Map<string, { expiresAt: number; hit: PersistentHit | null }>();
const persistentReadInFlight = new Map<string, Promise<PersistentHit | null>>();
const PERSISTENT_READ_TTL_MS = 15 * 60_000;
const authzCache = new Map<string, { expiresAt: number; authorized: boolean }>();
const authzInFlight = new Map<string, Promise<boolean>>();
let configCache: { expiresAt: number; value: { configured: boolean; endpoint: string; apiKey: string; error: string | null } } | null = null;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "private, no-store" } });
const num = (value: unknown) => { const n = Number(value); return Number.isFinite(n) ? n : 0; };
const hasRecords = (result: HistoryResult) => Number(result.overall?.total ?? 0) > 0 || result.stats.some((row) => row.total > 0 || row.success > 0 || row.cancelled > 0);
const pretty = (s: string) => s.replace(/[_-]/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

function readMemory(key: string): HistoryResult | null {
  const hit = historyCache.get(key);
  if (!hit) return null;
  if (hit.expiresAt <= Date.now()) { historyCache.delete(key); return null; }
  return hit.result;
}

function writeMemory(key: string, result: HistoryResult) {
  const now = Date.now();
  for (const [k, v] of historyCache) if (v.expiresAt <= now) historyCache.delete(k);
  while (historyCache.size >= MAX_CACHE_ENTRIES) {
    const first = historyCache.keys().next().value as string | undefined;
    if (!first) break;
    historyCache.delete(first);
  }
  const ttl = result.stale ? STALE_CACHE_TTL_MS : result.error || !result.configured ? FAILURE_CACHE_TTL_MS : SUCCESS_CACHE_TTL_MS;
  historyCache.set(key, { expiresAt: now + ttl, result });
}

async function authorize(admin: ReturnType<typeof createClient>, token: string): Promise<boolean> {
  const now = Date.now();
  const cached = authzCache.get(token);
  if (cached && cached.expiresAt > now) return cached.authorized;

  // Share concurrent verification for the same token; keep the existing
  // five-minute authorization cache and permission checks unchanged.
  const pending = authzInFlight.get(token);
  if (pending) return pending;

  const request = (async (): Promise<boolean> => {
    const { data: userData, error: userError } = await admin.auth.getUser(token);
    const user = userData?.user;
    if (userError || !user) return false;
    const [{ data: roles }, { data: perms }] = await Promise.all([
      admin.from("user_roles").select("role").eq("user_id", user.id),
      admin.from("employee_permissions").select("orders").eq("user_id", user.id).maybeSingle(),
    ]);
    const names = new Set((roles ?? []).map((r) => String(r.role)));
    const authorized = names.has("admin") || names.has("super_admin") || Boolean(perms?.orders);
    if (authorized) authzCache.set(token, { expiresAt: Date.now() + AUTHZ_CACHE_TTL_MS, authorized: true });
    return authorized;
  })();

  authzInFlight.set(token, request);
  try {
    return await request;
  } finally {
    if (authzInFlight.get(token) === request) authzInFlight.delete(token);
  }
}

async function getHoorinConfig(admin: ReturnType<typeof createClient>) {
  if (configCache && configCache.expiresAt > Date.now()) return configCache.value;
  const { data, error } = await admin.from("integrations").select("config,is_active").eq("name", "all_api_hoorin").maybeSingle();
  if (error) return { configured: true, endpoint: "", apiKey: "", error: error.message };
  const cfg = (data?.config ?? {}) as JsonRecord;
  const rawEndpoint = String(cfg.endpoint ?? "").trim();
  // Legacy dash.hoorin.com summary endpoint returns stale/placeholder RedX numbers (10/6/4)
  // for every phone. Always use Hoorin's current v1 search endpoint.
  const legacy = !rawEndpoint || /dash\.hoorin\.com/i.test(rawEndpoint) || !/\/v1\/search/i.test(rawEndpoint);
  const endpoint = legacy ? HOORIN_ENDPOINT : rawEndpoint;
  const value = { configured: Boolean(data?.is_active && String(cfg.api_key ?? "").trim()), endpoint, apiKey: String(cfg.api_key ?? "").trim(), error: null as string | null };
  configCache = { expiresAt: Date.now() + CONFIG_CACHE_TTL_MS, value };
  return value;
}

const COURIER_KEY_RE = /^(steadfast|steadfastcourier|redx|redex|redxbd|pathao|pathaocourier|carrybee|paperfly|ecourier|sundarban|sundarbancourier)$/;
const SKIP_KEY_RE = /^(data|summary|summaries|courierdata|couriers|courier|root|total|totals|overall|meta|result|response|payload|info|status|message|report|reports|details)$/;
const COUNT_KEYS = [
  "Total Parcels","Total Delivery","total_parcel","totalParcel","total","total_parcel_count","Total_parcels","total_parcels","totalParcelCount",
  "Delivered Parcels","Successful Delivery","success_parcel","successParcel","success","delivered","delivered_parcel","delivered_parcels","total_delivered","delivered_count",
  "Canceled Parcels","Canceled Delivery","Cancelled Parcels","cancelled_parcel","cancelled_parcels","canceled_parcels","cancelledParcel","cancel","cancelled","total_cancelled","cancelled_count",
];

function prettyCourier(normalizedKey: string, fallback: string) {
  const map: Record<string, string> = {
    steadfast: "Steadfast", steadfastcourier: "Steadfast",
    redx: "RedX", redex: "RedX", redxbd: "RedX",
    pathao: "Pathao", pathaocourier: "Pathao",
    carrybee: "Carrybee", paperfly: "Paperfly", ecourier: "eCourier",
    sundarban: "Sundarban", sundarbancourier: "Sundarban",
  };
  return map[normalizedKey] ?? fallback;
}

function parseStats(payload: unknown): CourierStat[] {
  if (!payload || typeof payload !== "object") return [];
  const found = new Map<string, CourierStat>();
  const normalizeKey = (key: string) => key.toLowerCase().replace(/[^a-z0-9]/g, "");
  const totalKeys = new Set(["totalparcels","totaldelivery","totalparcel","total","totalparcelcount","totalparcelscount","totalparcels","totalorders","parcelcount","ordercount","totalcount","allparcels"]);
  const successKeys = new Set(["deliveredparcels","successfuldelivery","successparcel","success","delivered","deliveredparcel","totaldelivered","deliveredcount","deliveredorders","successfulorders","successcount","completed","completedorders"]);
  const cancelledKeys = new Set(["canceledparcels","canceleddelivery","cancelledparcels","cancelledparcel","cancelledparcelscount","canceledparcels","canceledparcel","cancelled","canceled","cancel","totalcancelled","cancelledcount","cancelledorders","canceledorders","cancelcount"]);
  const nameKeys = ["name","courier","couriername","courier_name","provider","carrier","service","courierservice","couriertitle","title"];
  const readNumber = (sources: JsonRecord[], aliases: Set<string>) => {
    for (const source of sources) {
      for (const [key, value] of Object.entries(source)) {
        if (aliases.has(normalizeKey(key)) && value !== null && value !== undefined && value !== "") {
          const n = Number(value);
          if (Number.isFinite(n)) return n;
        }
      }
    }
    return 0;
  };
  const visit = (key: string, value: unknown, depth: number) => {
    if (!value || typeof value !== "object" || depth > 8) return;
    if (Array.isArray(value)) {
      for (const entry of value) if (entry && typeof entry === "object" && !Array.isArray(entry)) {
        visit(key, entry, depth + 1);
      }
      return;
    }

    const row = value as JsonRecord;
    const nested = [row.summary, row.stats, row.data, row.result]
      .filter((item): item is JsonRecord => !!item && typeof item === "object" && !Array.isArray(item));
    const sources = [row, ...nested];
    const total = readNumber(sources, totalKeys);
    const success = readNumber(sources, successKeys);
    const cancelled = readNumber(sources, cancelledKeys);
    const hasCounts = sources.some(source => Object.keys(source).some(k => totalKeys.has(normalizeKey(k)) || successKeys.has(normalizeKey(k)) || cancelledKeys.has(normalizeKey(k))));

    let rawName = "";
    for (const source of sources) {
      for (const field of nameKeys) {
        const match = Object.entries(source).find(([k,v]) => normalizeKey(k) === normalizeKey(field) && typeof v === "string" && v.trim());
        if (match) { rawName = String(match[1]).trim(); break; }
      }
      if (rawName) break;
    }
    if (!rawName && !SKIP_KEY_RE.test(normalizeKey(key)) && key !== "root") rawName = key;

    const normalizedKey = normalizeKey(rawName);
    if (hasCounts && rawName && !SKIP_KEY_RE.test(normalizedKey)) {
      const name = prettyCourier(normalizedKey, pretty(rawName));
      const id = normalizeKey(name);
      const prev = found.get(id);
      if (!prev || total > prev.total || (total === prev.total && success > prev.success)) {
        found.set(id, { name, total, success, cancelled });
      }
    }

    for (const [childKey, child] of Object.entries(row)) {
      if (child && typeof child === "object") visit(childKey, child, depth + 1);
    }
  };

  visit("root", payload, 0);
  return Array.from(found.values())
    .filter(s => s.total > 0 || s.success > 0 || s.cancelled > 0)
    .sort((a, b) => b.total - a.total);
}

function aggregateOverall(stats: CourierStat[]): CourierStat {
  let total = 0;
  let success = 0;
  let cancelled = 0;
  for (const row of stats) {
    total += Number(row.total) || 0;
    success += Number(row.success) || 0;
    cancelled += Number(row.cancelled) || 0;
  }
  return { name: "Overall", total, success, cancelled };
}

async function readPersistent(admin: ReturnType<typeof createClient>, phone: string): Promise<PersistentHit | null> {
  const cached = persistentReadCache.get(phone);
  if (cached && cached.expiresAt > Date.now()) return cached.hit;
  if (cached) persistentReadCache.delete(phone);

  const existing = persistentReadInFlight.get(phone);
  if (existing) return existing;

  const request = (async (): Promise<PersistentHit | null> => {
    const { data, error } = await admin.from("courier_history_cache").select("configured,stats,error,expires_at,fetched_at,steadfast_source").eq("phone", phone).maybeSingle();
    if (error || !data) return null;
    const rawStats = Array.isArray(data.stats) ? data.stats as CourierStat[] : [];
    const courierStats = rawStats.filter((row) => String(row.name).toLowerCase() !== "overall");
    const overall =
      rawStats.find((row) => String(row.name).toLowerCase() === "overall") ??
      aggregateOverall(courierStats);
    const result: HistoryResult = {
      configured: Boolean(data.configured),
      stats: courierStats,
      overall,
      error: typeof data.error === "string" ? data.error : null,
      source: "cache",
    };
    const fetchedAtMs = new Date(String(data.fetched_at ?? "")).getTime();
    return { result, fresh: result.configured && !result.error && data.steadfast_source === "hoorin-all-couriers-v4" && Number.isFinite(fetchedAtMs) && Date.now() - fetchedAtMs < SUCCESS_CACHE_TTL_MS, fetchedAtMs };
  })();

  persistentReadInFlight.set(phone, request);
  try {
    const hit = await request;
    persistentReadCache.set(phone, { expiresAt: Date.now() + PERSISTENT_READ_TTL_MS, hit });
    return hit;
  } finally {
    persistentReadInFlight.delete(phone);
  }
}

async function writePersistent(admin: ReturnType<typeof createClient>, phone: string, result: HistoryResult) {
  if (!result.configured || result.error) return;
  const now = Date.now();
  const courierStats = result.stats.filter((row) => String(row.name).toLowerCase() !== "overall");
  const overall = result.overall ?? aggregateOverall(courierStats);
  const persistedStats = [...courierStats, overall];
  // Successful results remain reusable for 24 hours; a later order can
  // explicitly bypass this shared phone snapshot once.
  const permanentExpiry = new Date("9999-12-31T23:59:59.999Z").toISOString();
  await admin.from("courier_history_cache").upsert({ phone, configured: true, stats: persistedStats, error: null, steadfast_source: "hoorin-all-couriers-v4", fetched_at: new Date(now).toISOString(), expires_at: permanentExpiry }, { onConflict: "phone" });
}

async function reserveProviderSlot(admin: ReturnType<typeof createClient>) {
  const { data, error } = await admin.rpc("reserve_courier_provider_slot", { p_gap_ms: GLOBAL_PROVIDER_GAP_MS });
  if (error) return 0;
  const wait = Number(data ?? 0);
  return Number.isFinite(wait) ? Math.max(0, Math.min(wait, 2_500)) : 0;
}

function parseOverall(payload: unknown): CourierStat | undefined {
  if (!payload || typeof payload !== "object") return undefined;
  const row = (payload as JsonRecord).overall;
  if (!row || typeof row !== "object" || Array.isArray(row)) return undefined;
  const value = row as JsonRecord;
  const total = num(value.total_parcels ?? value.total_parcel ?? value.total);
  const success = num(value.delivered_parcels ?? value.delivered ?? value.success);
  const cancelled = num(value.cancelled_parcels ?? value.cancelled ?? value.cancel);
  if (total <= 0 && success <= 0 && cancelled <= 0) return undefined;
  return { name: "Overall", total, success, cancelled };
}

async function fetchHoorin(admin: ReturnType<typeof createClient>, phone: string): Promise<HistoryResult> {
  const cfg = await getHoorinConfig(admin);
  if (cfg.error) return { configured: true, stats: [], error: cfg.error };
  if (!cfg.configured) return { configured: false, stats: [], error: null };
  let lastError = "Hoorin request failed";
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), HOORIN_TIMEOUT_MS);
    try {
      const separator = cfg.endpoint.includes("?") ? "&" : "?";
      const res = await fetch(`${cfg.endpoint}${separator}apiKey=${encodeURIComponent(cfg.apiKey)}&searchTerm=${encodeURIComponent(phone)}&view=full&cache=off`, { method: "GET", headers: { Accept: "application/json", "Cache-Control": "no-cache" }, signal: controller.signal });
      const text = await res.text();
      let payload: unknown = null;
      try { payload = JSON.parse(text); } catch { payload = null; }
      if (res.ok) {
        // A 200 response with invalid/empty transport data is not a successful
        // lookup and must never be cached as a permanent zero-record result.
        if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
          lastError = "Hoorin returned invalid JSON data";
          if (attempt < 2) { await sleep(250 * (attempt + 1)); continue; }
          return { configured: true, stats: [], error: lastError };
        }
        // A valid response with no matching records is still a successful
        // lookup and is cached permanently for this phone.
        const stats = parseStats(payload);
        const overall = aggregateOverall(stats);
        return { configured: true, stats, overall, error: null, source: "hoorin" };
      }
      lastError = `Hoorin HTTP ${res.status}`;
      if (attempt < 2 && (res.status === 429 || res.status >= 500)) { await sleep(300 * (attempt + 1)); continue; }
      return { configured: true, stats: [], error: lastError };
    } catch (e) {
      lastError = e instanceof Error ? e.message : "Hoorin network error";
      if (attempt < 2) { await sleep(250 * (attempt + 1)); continue; }
    } finally { clearTimeout(timeout); }
  }
  return { configured: true, stats: [], error: lastError };
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let index = 0; index < a.length; index += 1) difference |= a.charCodeAt(index) ^ b.charCodeAt(index);
  return difference === 0;
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceKey) return json({ error: "Server configuration missing" }, 500);
  const token = (req.headers.get("authorization") || "").replace(/^Bearer\\s+/i, "").trim();
  const internalWorkerToken = req.headers.get("x-crisal-worker-token") || "";
  const courierGuardToken = req.headers.get("x-courier-guard-token") || "";
  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

  if (courierGuardToken) {
    const { data: secretRow, error: secretError } = await admin.from("system_job_secrets")
      .select("secret").eq("name", "landing_purchase_dispatch").maybeSingle();
    const stored = String(secretRow?.secret ?? "");
    const expectedHash = stored.startsWith("sha256:") ? stored.slice(7) : "";
    const suppliedHash = await sha256Hex(courierGuardToken);
    if (secretError || !expectedHash || !constantTimeEqual(suppliedHash, expectedHash)) {
      return json({ error: "Unauthorized" }, 403);
    }
  } else if (internalWorkerToken) {
    const { data: config, error: configError } = await admin.from("crisal_ai_webhook_config")
      .select("worker_token").eq("id", true).maybeSingle();
    if (configError || !config?.worker_token || internalWorkerToken !== config.worker_token) {
      return json({ error: "Unauthorized" }, 403);
    }
  } else {
    if (!token) return json({ error: "Unauthorized" }, 401);
    if (!await authorize(admin, token)) return json({ error: "Unauthorized" }, 403);
  }
  let body: JsonRecord;
  try { body = await req.json(); } catch { return json({ error: "Invalid JSON" }, 400); }
  const phone = String(body.phone ?? "").replace(/\D/g, "");
  if (phone.length < 6 || phone.length > 20) return json({ error: "Invalid phone" }, 400);
  const orderCreatedAtMs = body.orderCreatedAt ? new Date(String(body.orderCreatedAt)).getTime() : 0;
  const forceRefresh = body.forceRefresh === true;
  const memory = readMemory(phone);
  if (!forceRefresh && !orderCreatedAtMs && memory && memory.configured && !memory.error && memory.overall) return json(memory);
  const persistent = await readPersistent(admin, phone);
  const orderIsNewerThanCache = Boolean(orderCreatedAtMs > 0 && persistent?.fetchedAtMs && orderCreatedAtMs > persistent.fetchedAtMs);
  const mustRefresh = forceRefresh || orderIsNewerThanCache;
  if (!mustRefresh && persistent?.fresh && !persistent.result.error && persistent.result.overall) { writeMemory(phone, persistent.result); return json(persistent.result); }
  const existing = inFlight.get(phone);
  if (existing) return json(await existing);
  const request = (async (): Promise<HistoryResult> => {
    const waitMs = await reserveProviderSlot(admin);
    if (waitMs > 0) await sleep(waitMs);
    const afterWait = await readPersistent(admin, phone);
    const orderStillNewerThanCache = Boolean(orderCreatedAtMs > 0 && afterWait?.fetchedAtMs && orderCreatedAtMs > afterWait.fetchedAtMs);
    if (!forceRefresh && !orderStillNewerThanCache && afterWait?.fresh && !afterWait.result.error && afterWait.result.overall) return afterWait.result;
    const result = await fetchHoorin(admin, phone);
    if (!result.error) {
      const live = {
        ...result,
        overall: result.overall ?? aggregateOverall(result.stats),
      };
      await writePersistent(admin, phone, live);
      return live;
    }
    return result;
  })();
  inFlight.set(phone, request);
  try { const result = await request; writeMemory(phone, result); return json(result); } finally { inFlight.delete(phone); }
});