import { supabaseAdmin } from "@/lib/personal-supabase/client.server";
import { LIVE_DATABASE_KEY, LIVE_DATABASE_URL } from "@/lib/personal-supabase/client";

export type CourierOverall = { total: number; success: number; cancelled: number };

export async function fetchCourierOverall(phone: string): Promise<CourierOverall | null> {
  const internalToken = String(process.env.LANDING_PURCHASE_DISPATCH_SECRET ?? "").trim();
  if (!internalToken) return null;
  try {
    const response = await fetch(`${LIVE_DATABASE_URL}/functions/v1/courier-history-bridge`, {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: LIVE_DATABASE_KEY, "x-courier-guard-token": internalToken },
      body: JSON.stringify({ phone }),
      signal: AbortSignal.timeout(4500),
    });
    if (!response.ok) return null;
    const result = await response.json().catch(() => null) as {
      configured?: boolean; error?: string | null;
      overall?: { total?: number; success?: number; cancelled?: number };
    } | null;
    if (!result?.configured || result.error || !result.overall) return null;
    return { total: Number(result.overall.total) || 0, success: Number(result.overall.success) || 0, cancelled: Number(result.overall.cancelled) || 0 };
  } catch { return null; }
}

// Same rule as the existing courier guard. Fails open (risk=false) on lookup failure.
export async function evaluateCourierRisk(phone: string): Promise<{ risk: boolean; overall: CourierOverall | null }> {
  try {
    const [settingsResult, overall] = await Promise.all([
      supabaseAdmin.from("site_settings").select("settings").order("id", { ascending: true }).limit(10),
      fetchCourierOverall(phone),
    ]);
    const settings = (Array.isArray(settingsResult.data) ? settingsResult.data : []).reduce(
      (merged, row) => ({ ...merged, ...((row?.settings ?? {}) as Record<string, unknown>) }), {} as Record<string, unknown>);
    if (settings.courier_guard_enabled === false || !overall) return { risk: false, overall };
    const thresholdRaw = Number(settings.courier_guard_success_percent ?? 60);
    const threshold = Number.isFinite(thresholdRaw) ? Math.max(0, Math.min(100, thresholdRaw)) : 60;
    const minRaw = Number(settings.courier_guard_min_parcels ?? 5);
    const minParcels = Number.isFinite(minRaw) ? Math.max(1, Math.floor(minRaw)) : 5;
    const allCancelled = overall.total > 0 && overall.cancelled >= overall.total && overall.success === 0;
    const blockAll3 = settings.courier_guard_block_all_cancelled_3 !== false;
    const blockAll4 = settings.courier_guard_block_all_cancelled_4 !== false;
    if (allCancelled && ((overall.total === 3 && blockAll3) || (overall.total === 4 && blockAll4))) return { risk: true, overall };
    if (overall.total < minParcels || threshold <= 0) return { risk: false, overall };
    return { risk: (overall.success / overall.total) * 100 < threshold, overall };
  } catch { return { risk: false, overall: null }; }
}
