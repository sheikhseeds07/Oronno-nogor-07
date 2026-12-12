import { useEffect } from "react";
import { useLocation } from "@tanstack/react-router";

function createVisitorId(): string {
  try {
    const cryptoApi = globalThis.crypto as Crypto & { randomUUID?: unknown } | undefined;
    if (cryptoApi && typeof cryptoApi.randomUUID === "function") return cryptoApi.randomUUID() as string;
  } catch {}
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}

const VISITOR_ID_KEY = "site-visitor-id";
const VISITOR_BEAT_KEY_PREFIX = "site-visitor-beat:";
const BEAT_WINDOW_MS = 3_600_000;

// Record one presence update per browser visitor per hour across all tracked
// pages and tabs, rather than writing again for every distinct landing path.
function shouldRecordBeat(visitorId: string): boolean {
  try {
    const key = `${VISITOR_BEAT_KEY_PREFIX}${visitorId}`;
    const last = Number(localStorage.getItem(key) || 0);
    if (Number.isFinite(last) && Date.now() - last < BEAT_WINDOW_MS) return false;
    localStorage.setItem(key, String(Date.now()));
    return true;
  } catch {
    // If browser storage is unavailable, preserve best-effort analytics.
    return true;
  }
}

export function SiteVisitorTracker() {
  const location = useLocation();

  useEffect(() => {
    const path = location.pathname;
    const trackable = path === "/" || path.startsWith("/landing/");
    if (!trackable) return;
    // Hidden/prerendered tabs must not spend a request at all.
    if (typeof document !== "undefined" && document.visibilityState === "hidden") return;

    const visitorId = (() => {
      const old = localStorage.getItem(VISITOR_ID_KEY);
      if (old) return old;
      const id = createVisitorId();
      localStorage.setItem(VISITOR_ID_KEY, id);
      return id;
    })();
    if (!shouldRecordBeat(visitorId)) return;

    let active = true;
    const controller = new AbortController();
    const recordVisit = async () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      if (!active) return;
      // The server resolves landing-page IDs through an isolate cache.
      await fetch("/api/visitor/heartbeat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: visitorId, path }),
        signal: controller.signal,
        keepalive: true,
      });
    };

    // Presence tracking is analytics-only and must not delay page rendering.
    let idleTimer = 0;
    const startTracking = () => { void recordVisit().catch(() => {}); };
    const idle = (window as unknown as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
    if (typeof idle === "function") idle(startTracking, { timeout: 4000 });
    else idleTimer = window.setTimeout(startTracking, 2000);
    return () => { active = false; controller.abort(); if (idleTimer) window.clearTimeout(idleTimer); };
  }, [location.pathname]);

  return null;
}
