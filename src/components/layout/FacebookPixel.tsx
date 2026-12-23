import { useEffect } from "react";
import { getCachedPixelId, setCachedPixelId, flushFbqQueue, trackPageView } from "@/lib/fbq";
import { captureMarketingSource, isPixelTrackingBlocked } from "@/lib/fb-context";

type Props = { eager?: boolean };

function loadScript() {
  if (typeof window === "undefined") return;

  const dispatchReady = () => {
    window.dispatchEvent(new Event("oronno:fb-pixel-ready"));
  };
  const loadedFbq = (window as unknown as { fbq?: { callMethod?: unknown } }).fbq;
  if (typeof loadedFbq === "function" && typeof loadedFbq.callMethod === "function") {
    dispatchReady();
    return;
  }

  const existing = document.querySelector<HTMLScriptElement>('script[data-oronno-fb-pixel="1"], script[src*="connect.facebook.net"][src*="fbevents.js"]');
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
  if (!w.fbq) {
    const n: any = function (...args: unknown[]) { n.callMethod ? n.callMethod.apply(n, args) : n.queue.push(args); };
    n.push = n;
    n.loaded = true;
    n.version = "2.0";
    n.queue = [];
    w.fbq = n;
    w._fbq = n;
  }
  const initialized = (w.__oronnoFbPixels ??= new Set<string>()) as Set<string>;
  if (!initialized.has(pixelId)) {
    // Keep event measurement code-controlled; prevent Meta auto-detected
    // button/microdata events from duplicating our explicit standard events.
    w.fbq("set", "autoConfig", false, pixelId);
    w.fbq("init", pixelId);
    initialized.add(pixelId);
  }
  loadScript();
  flushFbqQueue();
}

export function FacebookPixel({ eager = true }: Props) {
  useEffect(() => {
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
