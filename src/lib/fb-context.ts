// Tiny client-side helpers to gather Facebook ad attribution context
// (fbp / fbc cookies + current page URL) so the server can forward them
// to the Conversions API with Purchase events.

function readCookie(name: string): string | null {
  if (typeof document === "undefined") return null;
  const m = document.cookie.match(new RegExp("(?:^|; )" + name.replace(/([.$?*|{}()[\]\\/+^])/g, "\\$1") + "=([^;]*)"));
  return m ? decodeURIComponent(m[1]) : null;
}

function writeCookie(name: string, value: string, days = 90) {
  if (typeof document === "undefined") return;
  const maxAge = days * 24 * 60 * 60;
  const secure = typeof location !== "undefined" && location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${name}=${encodeURIComponent(value)}; Max-Age=${maxAge}; Path=/; SameSite=Lax${secure}`;
}

function ensureFbp(): string | null {
  const existing = readCookie("_fbp");
  if (existing) return existing;
  if (typeof document === "undefined") return null;
  // Format: fb.1.<ts_ms>.<random>
  const value = `fb.1.${Date.now()}.${Math.floor(Math.random() * 1e10)}`;
  writeCookie("_fbp", value);
  return value;
}

function ensureFbc(): string | null {
  const existing = readCookie("_fbc");
  if (typeof window === "undefined") return existing;
  try {
    const params = new URLSearchParams(window.location.search);
    const fbclid = params.get("fbclid");
    // A fresh ad click must replace an older click id, otherwise Meta
    // attributes the purchase to a stale (often expired) click.
    if (!fbclid) return existing;
    if (existing && existing.endsWith(`.${fbclid}`)) return existing;
    // Format: fb.1.<ts_ms>.<fbclid>
    const value = `fb.1.${Date.now()}.${fbclid}`;
    writeCookie("_fbc", value);
    return value;
  } catch {
    return existing;
  }
}

export const PIXEL_PROD_HOSTS = new Set(["oronnonogor.com", "www.oronnonogor.com", "sheikhseeds.com", "www.sheikhseeds.com"]);

/** Admin previews and non-production hosts must never fire Pixel/CAPI events. */
export function isPixelTrackingBlocked(): boolean {
  if (typeof window === "undefined") return true;
  if (!PIXEL_PROD_HOSTS.has(window.location.hostname.toLowerCase())) return true;
  return new URLSearchParams(window.location.search).get("admin_preview") === "1";
}

export type MarketingSource = "facebook_ads" | "tiktok_ads" | "organic" | "direct" | "unknown";

function classifyMarketingUrl(rawUrl: string): MarketingSource | null {
  try {
    const url = new URL(rawUrl);
    const params = url.searchParams;
    const utm = (params.get("utm_source") || "").trim().toLowerCase();
    const medium = (params.get("utm_medium") || "").trim().toLowerCase();
    const paidMedium = /^(paid|cpc|ppc|paid_social|paidsocial|ads|paid-social)$/.test(medium);
    if (params.get("fbclid") || (paidMedium && ["facebook", "facebook_ads", "meta", "meta_ads", "instagram", "instagram_ads", "fb", "ig"].includes(utm))) return "facebook_ads";
    if (params.get("ttclid") || (paidMedium && ["tiktok", "tiktok_ads", "tt"].includes(utm))) return "tiktok_ads";
    if (["google", "bing", "yahoo", "duckduckgo"].includes(utm)) return "organic";
    const host = url.hostname.toLowerCase();
    // Unpaid search and social referrals are Organic, not Direct.
    if (/(^|\.)((facebook|fb|instagram)\.com|fb\.me|tiktok\.com)$/.test(host)) return "organic";
    if (/(^|\.)((google|bing|yahoo|duckduckgo)\.)/.test(host)) return "organic";
  } catch { /* Ignore malformed URLs. */ }
  return null;
}

const ATTRIBUTION_URL_COOKIE = "_oronno_attribution_url_v2";
const META_TEST_SESSION_KEY = "oronno_meta_test_session_until_v1";

export function isMetaTestSession(): boolean {
  if (typeof window === "undefined") return false;
  const now = Date.now();
  try {
    const queryOptIn = new URLSearchParams(window.location.search).get("meta_test") === "1";
    let eventsManagerReferrer = false;
    if (document.referrer) {
      try { eventsManagerReferrer = new URL(document.referrer).hostname.toLowerCase() === "eventsmanager.facebook.com"; } catch { /* ignore */ }
    }
    if (queryOptIn || eventsManagerReferrer) {
      sessionStorage.setItem(META_TEST_SESSION_KEY, String(now + 30 * 60 * 1000));
    }
    const until = Number(sessionStorage.getItem(META_TEST_SESSION_KEY) ?? 0);
    if (until > now) return true;
    sessionStorage.removeItem(META_TEST_SESSION_KEY);
  } catch { /* test mode is opt-in and best-effort */ }
  return false;
}

function addMetaTestMarker(rawUrl: string): string {
  try {
    const url = new URL(rawUrl);
    url.searchParams.set("meta_test", "1");
    return url.toString();
  } catch { return rawUrl; }
}

function isOwnTrackingUrl(rawUrl: string | null): boolean {
  if (!rawUrl) return false;
  try { return PIXEL_PROD_HOSTS.has(new URL(rawUrl).hostname.toLowerCase()); } catch { return false; }
}
const MARKETING_SOURCE_COOKIE = "_oronno_marketing_source_v2";
const ATTRIBUTION_SESSION_KEY = "oronno_attribution_session_v1";

function readMarketingSourceFromUrl(): { source: MarketingSource; url: string } | null {
  if (typeof window === "undefined") return null;
  const currentUrl = window.location.href;
  const trackingUrl = isMetaTestSession() ? addMetaTestMarker(currentUrl) : currentUrl;
  const currentSource = classifyMarketingUrl(currentUrl);
  if (currentSource) return { source: currentSource, url: trackingUrl };
  const referrer = document.referrer || "";
  const referrerSource = referrer ? classifyMarketingUrl(referrer) : null;
  if (referrerSource) return { source: referrerSource, url: trackingUrl };
  if (referrer) {
    try {
      const refHost = new URL(referrer).hostname.toLowerCase();
      const ownHosts = new Set(["sheikhseeds.com", "www.sheikhseeds.com", "oronnonogor.com", "www.oronnonogor.com"]);
      if (!ownHosts.has(refHost)) return { source: "direct", url: trackingUrl };
    } catch { return { source: "direct", url: trackingUrl }; }
  }
  return null;
}

function isAdminLandingPreview(): boolean {
  if (typeof window === "undefined") return false;
  return window.location.pathname.startsWith("/landing/")
    && new URLSearchParams(window.location.search).get("admin_preview") === "1";
}

export function captureMarketingSource(): MarketingSource {
  if (typeof window === "undefined") return "direct";
  // Orders placed from the admin landing-page preview are internal tests,
  // not customer traffic. Ignore stale ad/referrer cookies for this session.
  if (isAdminLandingPreview()) return "direct";
  // Capture/refresh _fbp and _fbc (from fbclid) on every landing hit, before
  // navigation can drop the query string.
  ensureFbp();
  ensureFbc();
  const saved = readCookie(MARKETING_SOURCE_COOKIE) as MarketingSource | null;
  const fromUrl = readMarketingSourceFromUrl();
  // Save the original ad/referral URL before the visitor navigates to /checkout.
  // The checkout URL itself is not the acquisition source.
  if (fromUrl) {
    // A newly observed source supersedes stale click IDs from another platform.
    if (fromUrl.source !== "tiktok_ads") {
      writeCookie("_oronno_tiktok_attribution_at", "", 0);
      writeCookie("_ttclid", "", 0);
    }
    if (fromUrl.source !== "facebook_ads") writeCookie("_fbc", "", 0);
    writeCookie(MARKETING_SOURCE_COOKIE, fromUrl.source, 7);
    writeCookie(ATTRIBUTION_URL_COOKIE, fromUrl.url, 7);
    try { sessionStorage.setItem(ATTRIBUTION_SESSION_KEY, "1"); } catch { /* ignore */ }
    return fromUrl.source;
  }
  // Recover recent paid-click attribution before treating a new tab as Direct.
  // Cookies are short-lived and the click ID must have a matching capture timestamp.
  const savedAt = Number(readCookie("_oronno_tiktok_attribution_at") || 0);
  const ttclid = readCookie("_ttclid");
  const savedUrl = readCookie(ATTRIBUTION_URL_COOKIE);
  const freshTikTokClick = !!ttclid && /^[-_a-zA-Z0-9.]{8,500}$/.test(ttclid)
    && Number.isFinite(savedAt) && savedAt > 0 && Date.now() >= savedAt
    && Date.now() - savedAt <= 7 * 24 * 60 * 60 * 1000;
  if (freshTikTokClick || (saved === "tiktok_ads" && Number.isFinite(savedAt) && savedAt > 0 && Date.now() >= savedAt && Date.now() - savedAt <= 7 * 24 * 60 * 60 * 1000)) {
    try {
      const attributionUrl = new URL(isOwnTrackingUrl(savedUrl) ? savedUrl as string : window.location.href);
      if (ttclid) attributionUrl.searchParams.set("ttclid", ttclid);
      if (classifyMarketingUrl(attributionUrl.toString()) === "tiktok_ads") {
        writeCookie(MARKETING_SOURCE_COOKIE, "tiktok_ads", 7);
        writeCookie(ATTRIBUTION_URL_COOKIE, attributionUrl.toString(), 7);
        try { sessionStorage.setItem(ATTRIBUTION_SESSION_KEY, "1"); } catch { /* ignore */ }
        return "tiktok_ads";
      }
    } catch { /* Ignore malformed or untrusted attribution URLs. */ }
  }
  const fbc = ensureFbc();
  const parts = fbc?.split(".");
  const clickTime = parts?.length === 4 ? Number(parts[2]) : NaN;
  const clickId = parts?.length === 4 ? parts[3] : "";
  if (clickId && Number.isFinite(clickTime) && Date.now() >= clickTime && Date.now() - clickTime <= 7 * 24 * 60 * 60 * 1000) {
    try {
      const attributionUrl = new URL(isOwnTrackingUrl(savedUrl) ? savedUrl as string : window.location.href);
      attributionUrl.searchParams.set("fbclid", clickId);
      writeCookie(MARKETING_SOURCE_COOKIE, "facebook_ads", 7);
      writeCookie(ATTRIBUTION_URL_COOKIE, attributionUrl.toString(), 7);
      try { sessionStorage.setItem(ATTRIBUTION_SESSION_KEY, "1"); } catch { /* ignore */ }
      return "facebook_ads";
    } catch { /* Ignore malformed or untrusted attribution URLs. */ }
  }
  // Only a genuinely fresh visit without recoverable paid-click evidence is Direct.
  let sameSession = false;
  try {
    sameSession = sessionStorage.getItem(ATTRIBUTION_SESSION_KEY) === "1";
    if (!sameSession) sessionStorage.setItem(ATTRIBUTION_SESSION_KEY, "1");
  } catch { /* Treat unavailable session storage as a fresh Direct visit. */ }
  if (!sameSession) {
    writeCookie(MARKETING_SOURCE_COOKIE, "direct", 7);
    if (typeof window !== "undefined") writeCookie(ATTRIBUTION_URL_COOKIE, isMetaTestSession() ? addMetaTestMarker(window.location.href) : window.location.href, 7);
    return "direct";
  }
  // Recover a recent Facebook click captured in this same browser session,
  // even if SPA navigation reached checkout before the source URL was persisted.
  // A fresh FBC is a durable click record even when checkout opens in a
  // new tab and sessionStorage is not shared. Recover only within seven days.
  if (saved !== "facebook_ads") {
    const fbc = ensureFbc();
    const parts = fbc?.split(".");
    const clickTime = parts?.length === 4 ? Number(parts[2]) : NaN;
    const clickId = parts?.length === 4 ? parts[3] : "";
    if (clickId && Number.isFinite(clickTime) && Date.now() - clickTime >= 0 && Date.now() - clickTime <= 7 * 24 * 60 * 60 * 1000) {
      const savedUrl = readCookie(ATTRIBUTION_URL_COOKIE);
      try {
        const attributionUrl = new URL(isOwnTrackingUrl(savedUrl) ? savedUrl as string : window.location.href);
        attributionUrl.searchParams.set("fbclid", clickId);
        writeCookie(MARKETING_SOURCE_COOKIE, "facebook_ads", 7);
        writeCookie(ATTRIBUTION_URL_COOKIE, attributionUrl.toString(), 7);
        return "facebook_ads";
      } catch { /* Keep Direct if the URL cannot be safely recovered. */ }
    }
  }
  if (saved === "organic") return "organic";
  if (saved && ["facebook_ads", "tiktok_ads", "direct"].includes(saved)) return saved;
  return "direct";
}

export type FbContext = {
  fbp: string | null;
  fbc: string | null;
  source_url: string | null;
  marketing_source: MarketingSource;
};

export function getFbContext(): FbContext {
  const marketing_source = captureMarketingSource();
  return {
    fbp: ensureFbp(),
    fbc: ensureFbc(),
    source_url: typeof window !== "undefined"
      ? (isPixelTrackingBlocked() ? window.location.href : (() => {
          const savedUrl = readCookie(ATTRIBUTION_URL_COOKIE);
          const validUrl = isOwnTrackingUrl(savedUrl) ? savedUrl as string : window.location.href;
          const safeUrl = isMetaTestSession() ? addMetaTestMarker(validUrl) : validUrl;
          if (!isOwnTrackingUrl(savedUrl)) writeCookie(ATTRIBUTION_URL_COOKIE, safeUrl, 7);
          return safeUrl;
        })())
      : null,
    marketing_source,
  };
}
