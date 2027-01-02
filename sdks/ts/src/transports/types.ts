import type { custom } from "viem";

export type Fetch = typeof globalThis.fetch;

export type Eip1193Provider = Readonly<Parameters<typeof custom>[0]>;

export type HttpTransport = {
  readonly type: "http";
  readonly url: string;
  readonly fetch?: Fetch;
};

export type CustomTransport = {
  readonly type: "custom";
  readonly provider: Eip1193Provider;
};

export type FallbackTransport = {
  readonly type: "fallback";
  readonly transports: ReadonlyArray<HttpTransport>;
};

export type ChainTransport = HttpTransport | CustomTransport | FallbackTransport;

export type ServiceTransport = HttpTransport | FallbackTransport;
