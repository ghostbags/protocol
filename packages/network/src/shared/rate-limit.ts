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
};

export const createRateLimiter = (settings: RateLimitSettings): RateLimiter => {
  let windowStart = settings.now();
  let counts = new Map<string, number>();
  return {
    take: (key) => {
      const now = settings.now();
      if (now - windowStart >= settings.windowMs) {
        windowStart = now - ((now - windowStart) % settings.windowMs);
        counts = new Map();
      }
      const used = counts.get(key) ?? 0;
      if (used >= settings.limit) {
        return { allowed: false, retryAfterMs: windowStart + settings.windowMs - now };
      }
      counts.set(key, used + 1);
      return { allowed: true };
    },
  };
};
