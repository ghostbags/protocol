import type { HealthStatus } from "../shared/health.ts";
import { healthRoute, healthStatus } from "../shared/health.ts";
import type { NodeId } from "./config.ts";

export type VerifierHealth = {
  readonly service: "verifier";
  readonly status: HealthStatus;
  readonly nodeId: NodeId;
  readonly lastNonce: string | null;
};

export type HealthDeps = {
  readonly nodeId: NodeId;
  readonly lastNonce: () => bigint | undefined;
  readonly healthy: () => boolean;
};

export const verifierHealth = (
  nodeId: NodeId,
  lastNonce: bigint | undefined,
  healthy: boolean,
): VerifierHealth => ({
  service: "verifier",
  status: healthStatus(healthy),
  nodeId,
  lastNonce: lastNonce === undefined ? null : lastNonce.toString(),
});

export const healthRoutes = (deps: HealthDeps) =>
  healthRoute(() => verifierHealth(deps.nodeId, deps.lastNonce(), deps.healthy()));
