import { useEffect } from "react";
import { getCachedPixelId, setCachedPixelId, setActivePixelId, flushFbqQueue, trackPageView } from "@/lib/fbq";
import { captureMarketingSource, isPixelTrackingBlocked } from "@/lib/fb-context";

// Build marker so a live-browser check can prove this bundle is the one
// running (window.__oronnoFbPixelBuild) instead of a cached older chunk.
export const FB_PIXEL_BUILD = "2026-12-23-disable-pushstate-v4";

// Meta automatic configuration / automatic events fire their own
// PageView (no event_id, so it can never deduplicate against our
// browser+server pair) and a second AddToCart on add-to-cart button
// clicks, next to our explicit event_id events. Every event on this
// site is code-controlled, so autoConfig must be off for every Pixel
// instance on the page — including one initialised before this code
// ran (stale chunk / earlier bundle copy), which the old code skipped
// because it only set autoConfig on the init path.
function disableAutoConfig(pixelId?: string) {
  if (typeof window === "undefined") return;
  const w = window as unknown as Record<string, any>;
  if (typeof w.fbq !== "function") return;
  const ids = new Set<string>();
  if (pixelId) ids.add(pixelId);
  try {
    const pixels = typeof w.fbq.getState === "function" ? w.fbq.getState()?.pixels : null;
    if (Array.isArray(pixels)) {
      for (const p of pixels) {
        const id = String(p?.id ?? p ?? "");
        if (id) ids.add(id);
      }
    }
  } catch { /* getState is best-effort */ }
  for (const id of ids) {
    try { w.fbq("set", "autoConfig", false, id); } catch { /* ignore */ }
  }
}

// THE extra no-event-id PageView: fbevents.js hooks history.pushState /
// replaceState / popstate itself and fires an internal
// trackCustom('PageView') — no event_id, labelled "Custom event" in
// Test Events — on every SPA navigation, next to our explicit
// event_id PageView + server mirror. autoConfig off and the Events
// Manager "Automatic events" toggle do NOT stop this; it is Meta's
// built-in SPA PageView. The documented opt-out is
// fbq.disablePushState = true, and fbevents.js reads the flag when it
// loads, so it must be set on the stub BEFORE the script tag is
// appended (setting it after load cannot unhook history). We fire
// PageView ourselves on route change below, with event_id + mirror,
// so Meta's copy is pure duplicate.
function disablePushState() {
  if (typeof window === "undefined") return;
  const w = window as unknown as Record<string, any>;
  for (const key of ["fbq", "_fbq"]) {
    const fn = w[key];
    if (typeof fn === "function") {
      try { fn.disablePushState = true; } catch { /* ignore */ }
    }
  }
}

type Props = { eager?: boolean };

function loadScript() {
  if (typeof window === "undefined") return;
  // Must be on the stub before fbevents.js executes (see above).
  disablePushState();

  const dispatchReady = () => {
    // fbevents.js is live now: re-assert autoConfig off for every
    // Pixel Meta knows about before queued events flush, so automatic
    // PageView/AddToCart detection cannot start with the library.
    disableAutoConfig();
    window.dispatchEvent(new Event("oronno:fb-pixel-ready"));
  };
  const loadedFbq = (window as unknown as { fbq?: { callMethod?: unknown } }).fbq;
  if (typeof loadedFbq === "function" && typeof loadedFbq.callMethod === "function") {
    dispatchReady();
    return;
  }

  const scripts = document.querySelectorAll<HTMLScriptElement>('script[data-oronno-fb-pixel="1"], script[src*="connect.facebook.net"][src*="fbevents.js"]');
  // A second fbevents.js tag (another mount/injector) can create a
  // second Pixel instance that re-delivers every track call. Keep the
  // first tag only; extras that have not loaded yet are removed.
  scripts.forEach((tag, index) => { if (index > 0) tag.remove(); });
  const existing = scripts[0];
  if (existing) {
    // The script may have been inserted by an earlier mount. Reattach the
    // readiness listener instead of silently returning and stranding events.
    existing.addEventListener("load", dispatchReady, { once: true });
    return;
  }

  const script = document.createElement("script");
  script.async = true;
  script.dataset.oronnoFbPixel = "1";
  script.src = "https://connect.facebook.net/en_US/fbevents.js";
  script.addEventListener("load", dispatchReady, { once: true });
  script.addEventListener("error", () => {
    console.warn("[Meta Pixel] Browser library failed to load; queued events will remain available for retry.");
  }, { once: true });
  // Load immediately. Deferring to idle time can leave Test Events sessions
  // showing only server events while the browser queue has not been flushed.
  document.head.appendChild(script);
}
function initPixel(pixelId: string) {
  const w = window as unknown as Record<string, any>;
  w.__oronnoFbPixelBuild = FB_PIXEL_BUILD;
  // Browser events are sent with trackSingle to this ID only, so a
  // stale cached ID initialised earlier cannot double-deliver them.
  setActivePixelId(pixelId);
  if (!w.fbq) {
    const n: any = function (...args: unknown[]) { n.callMethod ? n.callMethod.apply(n, args) : n.queue.push(args); };
    n.push = n;
    n.loaded = true;
    n.version = "2.0";
    n.queue = [];
    w.fbq = n;
    w._fbq = n;
  }
  // Before init and before loadScript appends fbevents.js, so Meta's
  // own SPA PageView hook never installs on this page load.
  disablePushState();
  const initialized = (w.__oronnoFbPixels ??= new Set<string>()) as Set<string>;
  // Also trust Meta's own state: if fbevents already has this Pixel
  // (e.g. initialised by an earlier bundle copy), never init it again —
  // a second init creates a second instance that duplicates delivery.
  try {
    const pixels = typeof w.fbq?.getState === "function" ? w.fbq.getState()?.pixels : null;
    if (Array.isArray(pixels) && pixels.some((p: any) => String(p?.id ?? p) === pixelId)) {
      initialized.add(pixelId);
    }
  } catch { /* getState is best-effort */ }
  // Always set autoConfig off, even when this Pixel was already
  // initialised before this code ran: that path previously left
  // automatic events on, producing the extra no-event-id PageView
  // and the duplicate automatic AddToCart in Test Events.
  disableAutoConfig(pixelId);
  if (!initialized.has(pixelId)) {
    w.fbq("init", pixelId);
    initialized.add(pixelId);
    // Re-assert after init as well; Meta documents the set call on
    // either side of init, and this covers an init queued by an
    // earlier bundle copy without the autoConfig line.
    disableAutoConfig(pixelId);
  }
  loadScript();
  flushFbqQueue();
}

export function FacebookPixel({ eager = true }: Props) {
  useEffect(() => {
    (window as unknown as Record<string, unknown>).__oronnoFbPixelBuild = FB_PIXEL_BUILD;
    let cancelled = false;
    const runtime0 = window as unknown as Record<string, unknown>;
    let lastPath = typeof runtime0.__oronnoFbLastPath === "string" ? runtime0.__oronnoFbLastPath : "";
    let cleanup: (() => void) | undefined;

    const start = async () => {
      if (window.location.pathname.startsWith("/admin") || isPixelTrackingBlocked()) return;
      const runtime = window as unknown as Record<string, unknown>;
      if (runtime.__oronnoFacebookPixelOwner) return;
      runtime.__oronnoFacebookPixelOwner = true;

      captureMarketingSource();
      // Returning visitors: initialise from the cached Pixel ID immediately
      // instead of waiting on the config request (which delayed PageView).
      const cachedPixelId = getCachedPixelId();
      if (cachedPixelId) initPixel(cachedPixelId);
      const pageView = () => {
        // Capture ad/referrer attribution on every SPA navigation before the
        // route can drop query parameters; the first paid touch stays durable.
        captureMarketingSource();
        const path = window.location.pathname + window.location.search;
        if (window.location.pathname.startsWith("/admin") || isPixelTrackingBlocked() || path === lastPath) return;
        lastPath = path;
        (window as unknown as Record<string, unknown>).__oronnoFbLastPath = path;
        trackPageView();
      };

      const onPixelReady = () => flushFbqQueue();
      window.addEventListener("oronno:fb-pixel-ready", onPixelReady);

      const fetchConfig = async () => {
        const response = await fetch("/api/public/fb-pixel", { headers: { Accept: "application/json" } }).catch(() => null);
        return response?.ok ? await response.json().catch(() => null) : null;
      };
      let config = await fetchConfig();
      if (!config?.pixel_id) config = await fetchConfig(); // retry once on config failure
      if (cancelled || typeof window === "undefined") {
        runtime.__oronnoFacebookPixelOwner = false;
        window.removeEventListener("oronno:fb-pixel-ready", onPixelReady);
        return;
      }
      // Fall back to the last known Pixel ID when config lookup fails (but
      // never override an explicit enabled=false from the server).
      const pixelId = config?.enabled === false ? null
        : (typeof config?.pixel_id === "string" ? config.pixel_id : getCachedPixelId());
      if (!pixelId) {
        // Do not leave the global owner lock stuck when config lookup fails.
        // A later mount/navigation can then retry Pixel initialization.
        runtime.__oronnoFacebookPixelOwner = false;
        window.removeEventListener("oronno:fb-pixel-ready", onPixelReady);
        return;
      }
      setCachedPixelId(pixelId);
      initPixel(pixelId);
      pageView();

      const originalPushState = history.pushState;
      const originalReplaceState = history.replaceState;
      const onRoute = () => pageView();
      history.pushState = function (...args: Parameters<History["pushState"]>) { const result = originalPushState.apply(this, args); window.dispatchEvent(new Event("oronno:route-change")); return result; };
      history.replaceState = function (...args: Parameters<History["replaceState"]>) { const result = originalReplaceState.apply(this, args); window.dispatchEvent(new Event("oronno:route-change")); return result; };
      window.addEventListener("popstate", onRoute);
      window.addEventListener("oronno:route-change", onRoute);
      cleanup = () => {
        runtime.__oronnoFacebookPixelOwner = false;
        window.removeEventListener("oronno:fb-pixel-ready", onPixelReady);
        history.pushState = originalPushState;
        history.replaceState = originalReplaceState;
        window.removeEventListener("popstate", onRoute);
        window.removeEventListener("oronno:route-change", onRoute);
      };
    };

    if (eager) void start();
    else { const timer = window.setTimeout(() => void start(), 0); return () => { cancelled = true; window.clearTimeout(timer); cleanup?.(); }; }
    return () => { cancelled = true; cleanup?.(); };
  }, [eager]);

  return null;
}
