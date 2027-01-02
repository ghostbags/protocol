import type { HttpTransport } from "../transports/types.ts";

export type FetchRequest = {
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
};

export const fetchFromTransport = (
  transport: HttpTransport,
  request: FetchRequest,
): Promise<Response> =>
  (transport.fetch ?? globalThis.fetch)(request.url, { headers: { ...request.headers } });
