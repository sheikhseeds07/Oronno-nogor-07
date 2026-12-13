import { retiredStorageResponse } from "@/lib/retired-storage";
// The shop's production data now lives in the restored Supabase project.
// Keep this wrapper independent from workspace-injected VITE_* values so a stale
// deployment variable cannot silently point the storefront at a different DB.
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { getRequest } from "@tanstack/react-start/server";
import type { Database } from "./db.types";
import { publicReadProxyUrl, isPublicAnonRead } from "@/integrations/supabase/public-read-proxy";

export type TypedSupabaseClient = SupabaseClient<Database>;

export const LIVE_DATABASE_URL = "https://frtzlibogmethppqmhtr.supabase.co";
export const LIVE_DATABASE_KEY = "sb_publishable_IwyqncvDdP4OF2UDNMlK9g_bn6Hu6n1";

type PublicReadCache = {
  match(request: Request): Promise<Response | undefined>;
  put(request: Request, response: Response): Promise<void>;
};

function getPublicReadCache(): PublicReadCache | undefined {
  return (globalThis as { caches?: { default?: PublicReadCache } }).caches?.default;
}

function publicReadCacheTtl(pathname: string): number {
  if (pathname === "/rest/v1/landing_pages") return 300;
  if (pathname === "/rest/v1/products") return 30;
  if (pathname === "/rest/v1/site_settings") return 300;
  return 3600;
}

function publicReadCacheKey(rawUrl: string, accept: string): Request | null {
  try {
    const request = getRequest();
    const key = new URL("/__oronno_edge_cache/postgrest-read", request.url);
    const target = new URL(rawUrl);
    key.searchParams.set("url", target.pathname + target.search);
    key.searchParams.set("accept", accept);
    key.searchParams.set("v", "server-read-v1");
    return new Request(key.toString(), { method: "GET" });
  } catch {
    // Outside a request context, skip the Cache API and use the normal fetch path.
    return null;
  }
}

async function fetchCachedPublicRead(
  input: RequestInfo | URL,
  init: RequestInit | undefined,
  headers: Headers,
  rawUrl: string,
): Promise<Response> {
  const target = new URL(rawUrl);
  const range = headers.get("Range");
  const accept = headers.get("Accept") || "application/json";
  const ttl = publicReadCacheTtl(target.pathname);
  const cache = !range ? getPublicReadCache() : undefined;
  const key = cache ? publicReadCacheKey(rawUrl, accept) : null;

  if (cache && key) {
    try {
      const hit = await cache.match(key);
      if (hit) {
        const responseHeaders = new Headers(hit.headers);
        responseHeaders.set("X-Oronno-Pg-Cache", "HIT");
        return new Response(hit.body, { status: hit.status, statusText: hit.statusText, headers: responseHeaders });
      }
    } catch {
      // A cache read failure must never block a public read.
    }
  }

  const origin = await fetch(input, {
    ...init,
    headers,
    cf: { cacheEverything: true, cacheTtl: ttl },
  } as RequestInit);

  if (!cache || !key || !origin.ok || origin.status !== 200 || origin.headers.has("Set-Cookie")) {
    return origin;
  }

  try {
    const cacheHeaders = new Headers(origin.headers);
    cacheHeaders.set("Cache-Control", `public, max-age=${ttl}`);
    cacheHeaders.set("X-Oronno-Pg-Cache", "HIT");
    await cache.put(key, new Response(origin.clone().body, {
      status: origin.status,
      statusText: origin.statusText,
      headers: cacheHeaders,
    }));
  } catch {
    // Cache write failures must never affect the storefront.
  }

  const responseHeaders = new Headers(origin.headers);
  responseHeaders.set("X-Oronno-Pg-Cache", "MISS");
  return new Response(origin.body, {
    status: origin.status,
    statusText: origin.statusText,
    headers: responseHeaders,
  });
}

async function liveFetch(input: RequestInfo | URL, init?: RequestInit) {
  const retired = retiredStorageResponse(input);
  if (retired) return retired;
  const headers = new Headers(input instanceof Request ? input.headers : undefined);
  if (init?.headers) new Headers(init.headers).forEach((value, key) => headers.set(key, value));
  if (headers.get("Authorization") === `Bearer ${LIVE_DATABASE_KEY}`) headers.delete("Authorization");
  headers.set("apikey", LIVE_DATABASE_KEY);

  const method = (init?.method || (input instanceof Request ? input.method : "GET")).toUpperCase();
  const rawUrl = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
  const auth = headers.get("Authorization");
  const hasUserToken = Boolean(auth && auth !== `Bearer ${LIVE_DATABASE_KEY}`);
  const bodyText = typeof init?.body === "string" ? init.body : undefined;

  const proxied = publicReadProxyUrl(rawUrl, LIVE_DATABASE_URL, method, bodyText, hasUserToken);
  if (proxied) {
    const proxyHeaders = new Headers();
    const accept = headers.get("Accept");
    if (accept) proxyHeaders.set("Accept", accept);
    const range = headers.get("Range");
    if (range) proxyHeaders.set("Range", range);
    return fetch(proxied, { method: "GET", headers: proxyHeaders, signal: init?.signal ?? (input instanceof Request ? input.signal : undefined) });
  }

  if (typeof window === "undefined" && isPublicAnonRead(rawUrl, LIVE_DATABASE_URL, method, hasUserToken)) {
    return fetchCachedPublicRead(input, init, headers, rawUrl);
  }

  return fetch(input, { ...init, headers });
}

function createLiveClient(storageKey: string): TypedSupabaseClient {
  return createClient<Database>(LIVE_DATABASE_URL, LIVE_DATABASE_KEY, {
    db: { schema: "public" },
    global: { fetch: liveFetch },
    auth: { debug: false,
      storage: typeof window !== "undefined" ? window.localStorage : undefined,
      storageKey,
      persistSession: true,
      autoRefreshToken: true,
    },
  });
}

export const staffSupabase = createLiveClient("ss_staff_auth_frtzlibogmethppqmhtr_v1");
export const customerSupabase = createLiveClient("ss_customer_auth_frtzlibogmethppqmhtr_v1");

// Public storefront reads must never inherit a staff/customer login session.
// This keeps SSR and browser Shop queries on the same anonymous RLS path.
export const publicSupabase = createClient<Database>(LIVE_DATABASE_URL, LIVE_DATABASE_KEY, {
  db: { schema: "public" },
  global: { fetch: liveFetch },
  auth: { debug: false, persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
});

function activeClient() {
  if (typeof window === "undefined") return staffSupabase;
  const path = window.location.pathname;
  return path === "/login" || path === "/admin" || path.startsWith("/admin/")
    ? staffSupabase
    : customerSupabase;
}

export const supabase = new Proxy({} as TypedSupabaseClient, {
  get(_target, property) {
    const client = activeClient();
    const value = Reflect.get(client, property, client);
    return typeof value === "function" ? value.bind(client) : value;
  },
});
