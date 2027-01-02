export type RateLimitSettings = {
  readonly limit: number;
  readonly windowMs: number;
  readonly now: () => number;
};

export type RateDecision =
  | { readonly allowed: true }
  | { readonly allowed: false; readonly retryAfterMs: number };

export type RateLimiter = {
  readonly take: (key: string) => RateDecision;
  readonly check: (key: string) => RateDecision;
};

export const createRateLimiter = (settings: RateLimitSettings): RateLimiter => {
  let windowStart = settings.now();
  let counts = new Map<string, number>();
  const check = (key: string): RateDecision => {
    const now = settings.now();
    if (now - windowStart >= settings.windowMs) {
      windowStart = now - ((now - windowStart) % settings.windowMs);
      counts = new Map();
    }
    return (counts.get(key) ?? 0) >= settings.limit
      ? { allowed: false, retryAfterMs: windowStart + settings.windowMs - now }
      : { allowed: true };
  };
  return {
    check,
    take: (key) => {
      const decision = check(key);
      if (decision.allowed) {
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
      return decision;
    },
  };
};
