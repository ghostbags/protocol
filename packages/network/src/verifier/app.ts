import { createServiceApp } from "../shared/http.ts";
import type { CosignDeps } from "./cosign.ts";
import { cosignRoutes } from "./cosign.ts";
import { healthRoutes } from "./health.ts";

export type VerifierAppDeps = CosignDeps;

export const createVerifierApp = (deps: VerifierAppDeps) =>
  createServiceApp()
    .route("/", healthRoutes({ nodeId: deps.nodeId, lastNonce: deps.signer.lastNonce }))
    .route("/", cosignRoutes(deps));
