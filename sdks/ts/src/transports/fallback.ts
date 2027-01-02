import type { FallbackTransport, HttpTransport } from "./types.ts";

export const fallback = (transports: ReadonlyArray<HttpTransport>): FallbackTransport => ({
  type: "fallback",
  transports,
});
