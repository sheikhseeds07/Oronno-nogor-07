import { useEffect } from "react";
import { safeUUID } from "@/lib/uuid";
import { captureMarketingSource, type MarketingSource } from "@/lib/fb-context";

type TikTokBridge = (event: string, properties?: Record<string, unknown>, eventId?: string) => string;
declare global { interface Window { ttq?: any; __oronnoTikTokOwner?: boolean; __oronnoTikTokTrack?: TikTokBridge; } }

function init(pixelId: string) {
  if (typeof window === "undefined") return;
  const w = window as Window;
  if (!w.ttq) {
    (window as Window & { TiktokAnalyticsObject?: string }).TiktokAnalyticsObject = "ttq";
    const ttq: any = [];
    ttq.methods = ["page","track","identify","instances","debug","on","off","once","ready","alias","group","enableCookie","disableCookie"];
    ttq.setAndDefer = (target: any, method: string) => { target[method] = (...args: unknown[]) => target.push([method, ...args]); };
    for (const method of ttq.methods) ttq.setAndDefer(ttq, method);
    ttq.load = (id: string, options?: Record<string, unknown>) => {
      ttq._i = ttq._i || {};
      ttq._i[id] = [];
      ttq._i[id]._u = "https://analytics.tiktok.com/i18n/pixel/events.js";
      ttq._t = ttq._t || {};
      ttq._t[id] = Date.now();
      ttq._o = ttq._o || {};
      ttq._o[id] = options || {};
      const script = document.createElement("script");
      script.async = true;
      script.type = "text/javascript";
      script.dataset.oronnoTiktok = "1";
      script.src = "https://analytics.tiktok.com/i18n/pixel/events.js?sdkid=" + encodeURIComponent(id) + "&lib=ttq";
      if (!document.querySelector('script[data-oronno-tiktok="1"]')) document.head.appendChild(script);
    };
    w.ttq = ttq;
  }
  if (!w.ttq._i?.[pixelId]) w.ttq.load(pixelId);
}
function readCookie(name: string): string | null {
  const match = document.cookie.match(new RegExp("(?:^|; )" + name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "=([^;]*)"));
  return match ? decodeURIComponent(match[1]) : null;
}
function writeAttributionCookie(name: string, value: string) {
  document.cookie = name + "=" + encodeURIComponent(value) + "; Max-Age=7776000; Path=/; SameSite=Lax" + (location.protocol === "https:" ? "; Secure" : "");
}
function isTikTokEntry(): boolean {
  const params = new URLSearchParams(window.location.search);
  const source = (params.get("utm_source") || "").trim().toLowerCase();
  if (params.has("ttclid") || ["tiktok", "tiktok_ads", "tt"].includes(source)) return true;
  try {
    const referrerHost = document.referrer ? new URL(document.referrer).hostname.toLowerCase() : "";
    return /(^|\.)tiktok\.com$/i.test(referrerHost);
  } catch {
    return false;
  }
}

function writeSessionCookie(name: string, value: string) {
  document.cookie = name + "=" + encodeURIComponent(value) + "; Path=/; SameSite=Lax" + (location.protocol === "https:" ? "; Secure" : "");
}

type TikTokPublicConfig = { pixel_id: string | null; enabled: boolean };
const TIKTOK_CONFIG_CACHE_KEY = "oronno_tiktok_public_config_v1";
const TIKTOK_CONFIG_CACHE_TTL_MS = 5 * 60_000;

function readCachedTikTokConfig(): TikTokPublicConfig | null {
  try {
    const raw = localStorage.getItem(TIKTOK_CONFIG_CACHE_KEY);
    if (!raw) return null;
    const cached = JSON.parse(raw) as { savedAt?: number; config?: TikTokPublicConfig };
    if (!cached || typeof cached.savedAt !== "number" || Date.now() - cached.savedAt >= TIKTOK_CONFIG_CACHE_TTL_MS) {
      localStorage.removeItem(TIKTOK_CONFIG_CACHE_KEY);
      return null;
    }
    if (typeof cached.config?.enabled !== "boolean") return null;
    return {
      enabled: cached.config.enabled,
      pixel_id: typeof cached.config.pixel_id === "string" ? cached.config.pixel_id : null,
    };
  } catch {
    return null;
  }
}

function writeCachedTikTokConfig(config: TikTokPublicConfig) {
  try {
    localStorage.setItem(TIKTOK_CONFIG_CACHE_KEY, JSON.stringify({ savedAt: Date.now(), config }));
  } catch {
    // Browser storage is an optimization only.
  }
}

export function TikTokPixel() {
  useEffect(() => {
    if (window.location.pathname.startsWith("/admin") || window.__oronnoTikTokOwner) return;
    captureMarketingSource();
    if (isTikTokEntry()) {
      writeSessionCookie("_oronno_tiktok_session", "1");
      writeAttributionCookie("_oronno_tiktok_attribution_at", String(Date.now()));
    }
    if (readCookie("_oronno_tiktok_session") !== "1") return;

    window.__oronnoTikTokOwner = true;
    const initialClickId = new URLSearchParams(window.location.search).get("ttclid");
    if (initialClickId) {
      writeAttributionCookie("_ttclid", initialClickId);
      writeAttributionCookie("_oronno_tiktok_attribution_at", String(Date.now()));
    }
    if (!readCookie("_tt_external_id")) writeAttributionCookie("_tt_external_id", crypto.randomUUID());
    let lastPath = "";
    let configResolved = false;
    let enabled = false;
    type QueuedTikTokEvent = { event: string; properties: Record<string, unknown>; eventId: string; sourceUrl: string; marketingSource?: MarketingSource };
    const pendingEvents: QueuedTikTokEvent[] = [];
    const sendServer = (item: QueuedTikTokEvent, attempt = 0) => {
      const payload = {
        event: item.event, event_id: item.eventId, event_source_url: item.sourceUrl,
        properties: item.properties, ttclid: readCookie("_ttclid"), ttp: readCookie("_ttp"),
        externalId: readCookie("_tt_external_id"),
      };
      void fetch("/api/public/tiktok-events", {
        method: "POST", headers: { "Content-Type": "application/json" }, keepalive: true,
        body: JSON.stringify(payload),
      }).then(response => {
        if (!response.ok && (response.status === 429 || response.status >= 500) && attempt < 3) {
          window.setTimeout(() => sendServer(item, attempt + 1), [700, 1800, 4000][attempt]);
        }
      }).catch(() => {
        if (attempt < 3) window.setTimeout(() => sendServer(item, attempt + 1), [700, 1800, 4000][attempt]);
      });
    };
    const deliver = (item: QueuedTikTokEvent) => {
      if (!enabled || !window.ttq) return;
      // TikTok CompletePayment is reserved for orders attributed to TikTok Ads.
      // Organic/referral/direct and Facebook-attributed orders are never sent.
      if (item.event === "Purchase" && item.marketingSource !== "tiktok_ads") return;
      const pixelEvent = item.event === "PageView" ? "Pageview" : item.event === "Purchase" ? "CompletePayment" : item.event === "Lead" ? "SubmitForm" : item.event;
      try { window.ttq.track(pixelEvent, item.properties, { event_id: item.eventId }); } catch { /* server copy remains independent */ }
      sendServer(item);
    };
    const send: TikTokBridge = (event, properties = {}, eventId = safeUUID() ?? (Date.now() + "-" + Math.random().toString(36).slice(2))) => {
      const item: QueuedTikTokEvent = { event, properties, eventId, sourceUrl: window.location.href, ...(event === "Purchase" ? { marketingSource: captureMarketingSource() } : {}) };
      if (!configResolved) {
        if (pendingEvents.length < 200) pendingEvents.push(item);
        return eventId;
      }
      if (enabled) deliver(item);
      return eventId;
    };
    const pageView = () => {
      const path = window.location.pathname + window.location.search;
      if (path === lastPath || path.startsWith("/admin")) return;
      lastPath = path;
      send("PageView");
    };
    let active = true;
    const applyConfig = (config: TikTokPublicConfig) => {
      configResolved = true;
      if (!config.enabled || !config.pixel_id) { pendingEvents.length = 0; return; }
      init(config.pixel_id);
      enabled = true;
      const queued = pendingEvents.splice(0);
      queued.forEach(deliver);
      pageView();
    };
    const loadConfig = (attempt = 0) => {
      const cached = readCachedTikTokConfig();
      if (cached) {
        applyConfig(cached);
        return;
      }
      void fetch("/api/public/tiktok-events").then(response => {
        if (!response.ok) throw new Error("TikTok pixel config unavailable");
        return response.json();
      }).then(config => {
        if (!active) return;
        const normalized: TikTokPublicConfig = {
          enabled: config?.enabled === true,
          pixel_id: typeof config?.pixel_id === "string" ? config.pixel_id : null,
        };
        writeCachedTikTokConfig(normalized);
        applyConfig(normalized);
      }).catch(() => {
        if (!active) return;
        if (attempt < 3) window.setTimeout(() => loadConfig(attempt + 1), [700, 1800, 4000][attempt]);
        else { configResolved = true; pendingEvents.length = 0; }
      });
    };
    loadConfig();
    const originalPush = history.pushState, originalReplace = history.replaceState;
    const onRoute = () => pageView();
    history.pushState = function(...args: Parameters<History["pushState"]>) { const result = originalPush.apply(this, args); window.dispatchEvent(new Event("oronno:tiktok-route")); return result; };
    history.replaceState = function(...args: Parameters<History["replaceState"]>) { const result = originalReplace.apply(this, args); window.dispatchEvent(new Event("oronno:tiktok-route")); return result; };
    window.addEventListener("popstate", onRoute);
    window.addEventListener("oronno:tiktok-route", onRoute);
    window.__oronnoTikTokTrack = send;
    return () => {
      active = false;
      window.__oronnoTikTokOwner = false;
      history.pushState = originalPush;
      history.replaceState = originalReplace;
      window.removeEventListener("popstate", onRoute);
      window.removeEventListener("oronno:tiktok-route", onRoute);
      delete window.__oronnoTikTokTrack;
    };
  }, []);
  return null;
}
