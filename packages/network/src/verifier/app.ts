import { createServiceApp } from "../shared/http.ts";
import type { CosignDeps } from "./cosign.ts";
import { cosignRoutes, DEFAULT_INTERNAL_BODY_BYTES } from "./cosign.ts";
import { healthRoutes } from "./health.ts";
import type { PendingFeed } from "./pending.ts";
import { pendingRoutes } from "./pending.ts";

export type VerifierAppDeps = CosignDeps & {
  readonly feed: PendingFeed;
  readonly keepAliveMs?: number;
  readonly internalBodyBytes?: number | undefined;
};

export const createVerifierApp = (deps: VerifierAppDeps) =>
  createServiceApp()
    .route("/", healthRoutes({ nodeId: deps.nodeId, lastNonce: deps.signer.lastNonce }))
    .route("/", cosignRoutes(deps, deps.internalBodyBytes ?? DEFAULT_INTERNAL_BODY_BYTES))
    .route("/", pendingRoutes(deps));
