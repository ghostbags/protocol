import type { CustomTransport, Eip1193Provider } from "./types.ts";

export const custom = (provider: Eip1193Provider): CustomTransport => ({
  type: "custom",
  provider,
});
