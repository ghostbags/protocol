import { Hono } from "hono";
import type { NodeId } from "./config.ts";

export type VerifierHealth = {
  readonly service: "verifier";
  readonly status: "ok";
  readonly nodeId: NodeId;
  readonly lastNonce: string | null;
};

export type HealthDeps = {
  readonly nodeId: NodeId;
  readonly lastNonce: () => bigint | undefined;
};

export const verifierHealth = (nodeId: NodeId, lastNonce: bigint | undefined): VerifierHealth => ({
  service: "verifier",
  status: "ok",
  nodeId,
  lastNonce: lastNonce === undefined ? null : lastNonce.toString(),
});

export const healthRoutes = (deps: HealthDeps) =>
  new Hono().get("/health", (c) => c.json(verifierHealth(deps.nodeId, deps.lastNonce())));
