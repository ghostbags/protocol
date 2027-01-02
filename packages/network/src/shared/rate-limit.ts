export type RateLimitSettings = {
  readonly limit: number;
  readonly windowMs: number;
  readonly now: () => number;
};

export type RateDecision =
  | { readonly status: "allowed" }
  | { readonly status: "limited"; readonly retryAfterMs: number };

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
      ? { status: "limited", retryAfterMs: windowStart + settings.windowMs - now }
      : { status: "allowed" };
  };
  return {
    check,
    take: (key) => {
      const decision = check(key);
      if (decision.status === "allowed") {
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
      return decision;
    },
  };
};
