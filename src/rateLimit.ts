const WINDOW_MS = 60_000;
const requestTimestamps = new Map<string, number[]>();

export interface RateLimitResult {
  allowed: boolean;
  retryAfter: number;
  remaining: number;
}

// In-memory sliding window rate limiter replacing Redis Lua script.
export function checkRateLimit(tenantId: string, limit: number): RateLimitResult {
  if (!Number.isFinite(limit) || limit <= 0) {
    return { allowed: false, retryAfter: 60, remaining: 0 };
  }

  const now = Date.now();
  const cutoff = now - WINDOW_MS;
  const existing = requestTimestamps.get(tenantId) ?? [];
  const active = existing.filter((ts) => ts > cutoff);

  if (active.length >= limit) {
    const oldest = active[0] ?? now;
    const retryAfter = Math.max(1, Math.ceil((oldest + WINDOW_MS - now) / 1000));
    requestTimestamps.set(tenantId, active);
    return { allowed: false, retryAfter, remaining: 0 };
  }

  active.push(now);
  requestTimestamps.set(tenantId, active);
  return {
    allowed: true,
    retryAfter: 0,
    remaining: Math.max(0, limit - active.length),
  };
}
