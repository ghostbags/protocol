import type { Fetch, HttpTransport } from "./types.ts";

export type HttpTransportOptions = {
  readonly fetch?: Fetch;
};

export const http = (url: string, options: HttpTransportOptions = {}): HttpTransport => ({
  type: "http",
  url,
  ...options,
});
