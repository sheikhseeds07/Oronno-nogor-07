// Best-effort per-isolate rate limit. Each Edge Function isolate keeps a small in-memory window.
export function createRateLimiter(maxKeys = 2048) {
  const windows = new Map<string, { count: number; reset: number }>();
  return (key: string, limit: number, windowMs: number, now = Date.now()): boolean => {
    const current = windows.get(key);
    if (current && current.reset > now) { if (current.count >= limit) return false; current.count++; return true; }
    windows.delete(key);
    if (windows.size >= maxKeys) { for (const [id, value] of windows) if (value.reset <= now) windows.delete(id); if (windows.size >= maxKeys) return false; }
    windows.set(key, { count: 1, reset: now + windowMs }); return true;
  };
}
