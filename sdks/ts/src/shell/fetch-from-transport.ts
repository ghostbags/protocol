import type { HttpTransport } from "../transports/types.ts";

export type FetchRequest = {
  readonly url: string;
  readonly method: "GET" | "POST";
  readonly body: string | undefined;
  readonly timeoutMs: number | undefined;
};

const JSON_HEADERS = { accept: "application/json" };

const requestInit = (request: FetchRequest): RequestInit => ({
  method: request.method,
  headers:
    request.body === undefined
      ? { ...JSON_HEADERS }
      : { ...JSON_HEADERS, "content-type": "application/json" },
  ...(request.body === undefined ? null : { body: request.body }),
  ...(request.timeoutMs === undefined ? null : { signal: AbortSignal.timeout(request.timeoutMs) }),
});

export const fetchFromTransport = (
  transport: HttpTransport,
  request: FetchRequest,
): Promise<Response> => (transport.fetch ?? globalThis.fetch)(request.url, requestInit(request));
