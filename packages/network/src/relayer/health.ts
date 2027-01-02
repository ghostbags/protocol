import type { HealthStatus } from "../shared/health.ts";
import { healthRoute, healthStatus } from "../shared/health.ts";
import type { Address } from "viem";

export type FeedStatus = {
  readonly connected: boolean;
};

export type RelayerStatus = {
  readonly feeds: ReadonlyArray<FeedStatus>;
  readonly sent: number;
  readonly lastLandedNonce: bigint | undefined;
  readonly failing: boolean;
};

export type RelayerHealth = {
  readonly service: "relayer";
  readonly status: HealthStatus;
  readonly address: Address;
  readonly feeds: ReadonlyArray<FeedStatus>;
  readonly sent: number;
  readonly lastLandedNonce: string | null;
};

export const relayerHealth = (address: Address, status: RelayerStatus): RelayerHealth => ({
  service: "relayer",
  status: healthStatus(status.feeds.some((feed) => feed.connected) && !status.failing),
  address,
  feeds: status.feeds,
  sent: status.sent,
  lastLandedNonce: status.lastLandedNonce === undefined ? null : status.lastLandedNonce.toString(),
});

export type RelayerHealthDeps = {
  readonly address: Address;
  readonly status: () => RelayerStatus;
};

export const relayerHealthRoutes = (deps: RelayerHealthDeps) =>
  healthRoute(() => relayerHealth(deps.address, deps.status()));
