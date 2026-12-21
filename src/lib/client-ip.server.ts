import { getRequestHeader, getRequestIP } from "@tanstack/react-start/server";

// The site sits behind Cloudflare, so cf-connecting-ip is the real visitor IP
// as seen by Cloudflare and must win over x-forwarded-for, whose first entry
// was often a proxy/edge address and made browser-vs-server IP matching fail.
// Priority: cf-connecting-ip > x-real-ip > x-forwarded-for (first entry) >
// the framework's own request IP as a last resort (direct/local requests).

export function isValidIp(value: string): boolean {
  const ip = value.trim().replace(/^\[|\]$/g, "").split("%")[0];
  if (!ip) return false;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) {
    return ip.split(".").every((part) => Number(part) <= 255 && String(Number(part)) === part);
  }
  if (ip.includes(":")) {
    // IPv6 (optionally with an embedded IPv4 tail). Reject anything that is
    // not hex groups / "::" compression so header junk never reaches Meta/DB.
    if (!/^[0-9a-fA-F:]+$/.test(ip.replace(/\d{1,3}(\.\d{1,3}){3}$/, ""))) return false;
    const halves = ip.split("::");
    if (halves.length > 2) return false;
    const groups = ip.split(":").filter((group) => group !== "");
    if (halves.length === 1 && groups.length !== 8 && !/\d{1,3}(\.\d{1,3}){3}$/.test(ip)) return false;
    if (groups.length > 8) return false;
    return groups.every((group) => /^[0-9a-fA-F]{1,4}$/.test(group) || /^\d{1,3}(\.\d{1,3}){3}$/.test(group));
  }
  return false;
}

export function normalizeIp(value: string | null | undefined): string | null {
  if (!value) return null;
  const first = String(value).split(",")[0].trim().replace(/^\[|\]$/g, "").split("%")[0];
  return isValidIp(first) ? first : null;
}

export function getClientIp(): string | null {
  return (
    normalizeIp(getRequestHeader("cf-connecting-ip")) ??
    normalizeIp(getRequestHeader("x-real-ip")) ??
    normalizeIp(getRequestHeader("x-forwarded-for")) ??
    normalizeIp(getRequestIP({ xForwardedFor: true }))
  );
}
