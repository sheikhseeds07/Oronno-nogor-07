import { legacyMediaKey, r2MediaUrl } from "./r2-media";
import { R2_IMAGE_PLACEHOLDER } from "./r2";

export const IMAGE_PLACEHOLDER = R2_IMAGE_PLACEHOLDER;
const MEDIA_ENDPOINT = import.meta.env.VITE_R2_PUBLIC_URL;

function resolveImage(value: string, depth = 0): string {
  if (depth > 3) return IMAGE_PLACEHOLDER;
  if (value.startsWith("data:image/") || value.startsWith("blob:")) return value;
  try {
    const url = new URL(value, "https://sheikhseeds.com");
    if (url.protocol !== "https:" && url.protocol !== "http:") return IMAGE_PLACEHOLDER;
    if (url.username || url.password) return IMAGE_PLACEHOLDER;
    if (url.origin === "https://sheikhseeds.com" && url.pathname === "/media") {
      const asset = url.searchParams.get("asset");
      if (asset) return r2MediaUrl(asset, MEDIA_ENDPOINT) ?? IMAGE_PLACEHOLDER;
      const source = url.searchParams.get("src");
      return source ? resolveImage(source, depth + 1) : IMAGE_PLACEHOLDER;
    }
    const legacy = legacyMediaKey(url.toString());
    if (legacy) return r2MediaUrl(legacy, MEDIA_ENDPOINT) ?? IMAGE_PLACEHOLDER;
    if (/(?:^|\.)supabase\.(?:co|in)$/i.test(url.hostname) || url.pathname.startsWith("/storage/v1/")) return IMAGE_PLACEHOLDER;
    if (/(?:^|\.)r2\.cloudflarestorage\.com$/i.test(url.hostname)) return IMAGE_PLACEHOLDER;
    if (value.startsWith("//")) return url.toString();
    if (!/^[a-z][a-z0-9+.-]*:/i.test(value)) return `${url.pathname}${url.search}${url.hash}`;
    return url.toString();
  } catch { return IMAGE_PLACEHOLDER; }
}

export function toImg(url: string | null | undefined, opts: { w?: number; h?: number; q?: number } = {}): string {
  if (typeof url !== "string" || !url.trim()) return IMAGE_PLACEHOLDER;
  const source = resolveImage(url.trim());
  // Resize only same-zone R2 media URLs. Keep external, data, blob and legacy
  // non-R2 URLs unchanged so existing image sources remain compatible.
  if (import.meta.env.DEV || !source.startsWith("/media?asset=")) return source;
  const width = Number.isFinite(opts.w) ? Math.min(2400, Math.max(64, Math.round(opts.w!))) : undefined;
  const height = Number.isFinite(opts.h) ? Math.min(2400, Math.max(64, Math.round(opts.h!))) : undefined;
  const quality = Number.isFinite(opts.q) ? Math.min(90, Math.max(40, Math.round(opts.q!))) : 75;
  const parameters = ["format=auto", width ? `width=${width}` : "", height ? `height=${height}` : "", `quality=${quality}`].filter(Boolean).join(",");
  return `/cdn-cgi/image/${parameters}${source}`;
}

export function imgSrcSet(url: string | null | undefined, widths: number[], q = 75): string {
  if (!url || widths.length === 0) return "";
  const candidates = [...new Set(widths)]
    .filter((w) => Number.isFinite(w) && w > 0)
    .sort((a, b) => a - b)
    .map((w) => {
      const source = toImg(url, { w, q });
      return source === IMAGE_PLACEHOLDER ? "" : `${source} ${Math.round(w)}w`;
    })
    .filter(Boolean);
  return candidates.join(", ");
}

export function safeImageSrcSet(value: string | undefined): string | undefined {
  if (!value || value.includes("data:")) return undefined;
  // Cloudflare transform URLs contain commas inside the path
  // (/cdn-cgi/image/format=auto,width=500,quality=75/media?...), so candidates
  // must be split on the width/density descriptor, never on commas.
  const matches = [...value.matchAll(/(\S+)\s+(\d+w|\d+(?:\.\d+)?x)(?=\s*(?:,|$))/g)];
  const parsed: Array<[string, string | undefined]> = matches.length
    ? matches.map((m) => [m[1], m[2]] as [string, string])
    : [[value.trim(), undefined]];
  const candidates = parsed.map(([source, descriptor]) => {
    if (!source || /\s/.test(source)) return "";
    const normalized = toImg(source);
    return normalized === IMAGE_PLACEHOLDER ? "" : `${normalized}${descriptor ? ` ${descriptor}` : ""}`;
  }).filter(Boolean);
  return candidates.length ? candidates.join(", ") : undefined;
}

// Compatibility for callers outside SafeImage: one failure, no retry/timer.
export function imgFallback(e: { currentTarget: HTMLImageElement }, _original?: string | null) {
  const el = e.currentTarget;
  el.onerror = null;
  if (el.dataset.imgFailed === "1") return;
  el.dataset.imgFailed = "1";
  el.removeAttribute("srcset");
  el.src = IMAGE_PLACEHOLDER;
}

export function markImgLoaded(e: { currentTarget: HTMLImageElement }) {
  e.currentTarget.dataset.imgLoaded = "1";
}
