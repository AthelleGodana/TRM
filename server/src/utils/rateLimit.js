// A small in-memory sliding-window limiter, keyed by whatever identifies
// the caller (e.g. the onboarding user). Enough for one API process; a
// multi-instance deployment would move this to a shared store.
export function createRateLimiter({ limit, windowMs }) {
  const hits = new Map();
  return {
    // True if this call is allowed (and counts it).
    take(key, now = Date.now()) {
      const recent = (hits.get(key) || []).filter((t) => now - t < windowMs);
      if (recent.length >= limit) { hits.set(key, recent); return false; }
      recent.push(now);
      hits.set(key, recent);
      if (hits.size > 10000) {
        for (const [k, list] of hits) if (!list.some((t) => now - t < windowMs)) hits.delete(k);
      }
      return true;
    },
    reset() { hits.clear(); },
  };
}
