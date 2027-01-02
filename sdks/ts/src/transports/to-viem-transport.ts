import { custom as viemCustom, fallback as viemFallback, http as viemHttp } from "viem";
import type { Transport } from "viem";
import type { ChainTransport, HttpTransport } from "./types.ts";

const toViemHttp = (transport: HttpTransport): Transport =>
  viemHttp(transport.url, transport.fetch === undefined ? {} : { fetchFn: transport.fetch });

export const toViemTransport = (transport: ChainTransport): Transport => {
  switch (transport.type) {
    case "http":
      return toViemHttp(transport);
    case "custom":
      return viemCustom(transport.provider);
    case "fallback":
      return viemFallback(transport.transports.map(toViemHttp));
    default: {
      const unknownTransport: never = transport;
      return unknownTransport;
    }
  }
};
