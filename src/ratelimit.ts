// Per-IP rate limiting for fresh probes (cache hits are free).
//
// Layers, outermost first:
//  1. Cloudflare WAF rate-limiting rule on /api/check (set in the dashboard; see README). Global and exact.
//  2. Optional RATE_LIMITER binding (Workers Rate Limiting API), used if bound.
//  3. This in-memory sliding window. Per isolate only, so approximate, but free and always on.

export interface RateLimiter {
  limit(opts: { key: string }): Promise<{ success: boolean }>;
}

const WINDOW_MS = 60_000;
const MAX_PER_WINDOW = 10;
const hits = new Map<string, number[]>();

function memoryLimit(key: string): boolean {
  const now = Date.now();
  const recent = (hits.get(key) ?? []).filter((t) => now - t < WINDOW_MS);
  if (recent.length >= MAX_PER_WINDOW) {
    hits.set(key, recent);
    return false;
  }
  recent.push(now);
  hits.set(key, recent);
  if (hits.size > 10_000) hits.clear(); // keep the isolate's memory bounded
  return true;
}

export async function allow(ip: string, binding?: RateLimiter): Promise<boolean> {
  if (!memoryLimit(ip)) return false;
  if (binding) return (await binding.limit({ key: ip })).success;
  return true;
}
