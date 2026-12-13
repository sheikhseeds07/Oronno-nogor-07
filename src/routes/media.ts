import { createFileRoute } from "@tanstack/react-router";
import { getCloudflareR2Bucket } from "@/lib/cloudflare-r2.server";
import { legacyMediaKey, legacyMediaBucket, safePublicMediaKey, PUBLIC_MEDIA_BUCKETS } from "@/lib/r2-media";
import { readR2Image, R2_IMAGE_PLACEHOLDER } from "@/lib/r2";

type R2ObjectLike = {
  body: ReadableStream<Uint8Array>;
  httpEtag?: string;
  writeHttpMetadata?: (headers: Headers) => void;
};
type R2BucketLike = { get(key: string): Promise<R2ObjectLike | null> };
type EdgeCache = { match(key: Request): Promise<Response | undefined>; put(key: Request, response: Response): Promise<void>; delete?(key: Request): Promise<boolean> };
type Snapshot = { body: ArrayBuffer; headers: Headers };

function response(body: BodyInit | null, status: number, policy: string, initial?: Headers) {
  const headers = new Headers(initial);
  for (const name of ["Cache-Control", "CDN-Cache-Control", "Cloudflare-CDN-Cache-Control"]) headers.set(name, policy);
  headers.delete("Set-Cookie");
  return new Response(body, { status, headers });
}

function placeholderResponse() {
  return response(null, 302, "private, no-store", new Headers({ Location: R2_IMAGE_PLACEHOLDER }));
}

async function readR2(bucket: R2BucketLike, key: string): Promise<Snapshot | null> {
  const object = await bucket.get(key);
  if (!object) return null;
  const headers = new Headers();
  object.writeHttpMetadata?.(headers);
  if (object.httpEtag) headers.set("ETag", object.httpEtag);
  const body = await new Response(object.body).arrayBuffer();
  headers.set("Content-Length", String(body.byteLength));
  return { headers, body };
}

// Coalesce simultaneous cache misses for the same asset into one R2 read.
const inFlightMediaReads = new Map<string, Promise<Snapshot | null>>();
function readR2Shared(bucket: R2BucketLike, key: string): Promise<Snapshot | null> {
  const existing = inFlightMediaReads.get(key);
  if (existing) return existing;
  const pending = readR2(bucket, key).finally(() => {
    if (inFlightMediaReads.get(key) === pending) inFlightMediaReads.delete(key);
  });
  inFlightMediaReads.set(key, pending);
  return pending;
}

async function serveMedia(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const rawKey = url.searchParams.get("asset");
  const source = url.searchParams.get("src");
  const requestedBucket = rawKey ? rawKey.split("/")[0] : source ? legacyMediaBucket(source) : null;
  if (requestedBucket && !PUBLIC_MEDIA_BUCKETS.has(requestedBucket)) return response("Media bucket not allowed", 403, "private, no-store");
  const key = rawKey ? safePublicMediaKey(rawKey) : source ? legacyMediaKey(source) : null;
  if (!key) return response("Invalid media asset", 400, "private, no-store");

  const cache = (globalThis as typeof globalThis & { caches?: { default?: EdgeCache } }).caches?.default;
  const cacheUrl = new URL("/media", url.origin);
  cacheUrl.searchParams.set("asset", key);
  const cacheKey = new Request(cacheUrl, { method: "GET" });
  let delivered: Response | undefined;
  try { delivered = await cache?.match(cacheKey); } catch { /* cache failures do not fail media */ }
  if (delivered && !delivered.ok) {
    // Older deployments could cache a temporary R2 miss as a 302 placeholder.
    // Discard that negative cache entry so a later successful upload can appear.
    try { await cache?.delete?.(cacheKey); } catch { /* cache failures do not fail media */ }
    delivered = undefined;
  }
  if (!delivered) {
    const bucket = getCloudflareR2Bucket<R2BucketLike>();
    if (!bucket) return placeholderResponse();
    const object = key.includes("/thank-you-audio/") ? await readR2Shared(bucket, key) : await readR2Image(() => readR2Shared(bucket, key));
    delivered = object === null || object === R2_IMAGE_PLACEHOLDER
      ? placeholderResponse()
      : response(object.body, 200, "public, max-age=31536000, s-maxage=31536000, immutable", object.headers);
    delivered.headers.set("X-Oronno-Media-Cache", "MISS");
    // Cache only real image bytes. A missing object must never poison the key.
    if (delivered.status === 200) {
      try { await cache?.put(cacheKey, delivered.clone()); } catch { /* return the R2 result */ }
    }
  } else {
    delivered = new Response(delivered.body, delivered);
    delivered.headers.set("X-Oronno-Media-Cache", "HIT");
  }
  const etag = delivered.headers.get("ETag");
  const condition = request.headers.get("If-None-Match");
  if (delivered.ok && etag && condition?.split(",").some(value => value.trim() === etag || value.trim() === "*")) {
    const headers = new Headers(delivered.headers);
    headers.delete("Content-Length");
    return new Response(null, { status: 304, headers });
  }
  return delivered;
}

export const Route = createFileRoute("/media")({
  server: { handlers: { GET: ({ request }) => serveMedia(request) } },
});
