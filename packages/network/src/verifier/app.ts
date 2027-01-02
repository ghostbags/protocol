import { createServiceApp } from "../shared/http.ts";
import type { NodeId } from "./config.ts";
import { healthRoutes } from "./health.ts";
import type { ResultSigner } from "./signer.ts";

export type VerifierAppDeps = {
  readonly nodeId: NodeId;
  readonly signer: ResultSigner;
};

export const createVerifierApp = (deps: VerifierAppDeps) =>
  createServiceApp().route(
    "/",
    healthRoutes({ nodeId: deps.nodeId, lastNonce: deps.signer.lastNonce }),
  );
