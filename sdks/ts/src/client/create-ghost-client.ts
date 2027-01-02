import type { GhostChain } from "../chains/types.ts";
import { localProver } from "../prover/local-prover.ts";
import type { Prover } from "../prover/types.ts";
import { secureRandomBytes, systemNow, timerSleep } from "../shell/defaults.ts";
import type { ChainTransport, ServiceTransport } from "../transports/types.ts";

export type GhostClientConfig = {
  readonly chain: GhostChain;
  readonly appId?: number;
  readonly transport: ChainTransport;
  readonly verifiers?: ServiceTransport;
  readonly indexer?: ServiceTransport;
  readonly prover?: Prover;
  readonly now?: () => number;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly randomBytes?: (length: number) => Uint8Array;
};

export type GhostClientData = {
  readonly chain: GhostChain;
  readonly appId: number | undefined;
  readonly transport: ChainTransport;
  readonly verifiers: ServiceTransport | undefined;
  readonly indexer: ServiceTransport | undefined;
  readonly prover: Prover;
  readonly now: () => number;
  readonly sleep: (ms: number) => Promise<void>;
  readonly randomBytes: (length: number) => Uint8Array;
};

export type GhostClient<Extended extends object = object> = GhostClientData &
  Extended & {
    readonly extend: <const Added extends object>(
      decorator: (client: GhostClient<Extended>) => Added,
    ) => GhostClient<Extended & Added>;
  };

const withExtend = <Extended extends object>(
  data: GhostClientData & Extended,
): GhostClient<Extended> => {
  const extend = <const Added extends object>(
    decorator: (client: GhostClient<Extended>) => Added,
  ): GhostClient<Extended & Added> =>
    withExtend<Extended & Added>({ ...data, ...decorator(client) });
  const client: GhostClient<Extended> = { ...data, extend };
  return client;
};

export const createGhostClient = (config: GhostClientConfig): GhostClient =>
  withExtend({
    chain: config.chain,
    appId: config.appId,
    transport: config.transport,
    verifiers: config.verifiers,
    indexer: config.indexer,
    prover: config.prover ?? localProver(),
    now: config.now ?? systemNow,
    sleep: config.sleep ?? timerSleep,
    randomBytes: config.randomBytes ?? secureRandomBytes,
  });
