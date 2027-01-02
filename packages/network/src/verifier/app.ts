import { createServiceApp } from "../shared/http.ts";
import type { CosignDeps } from "./cosign.ts";
import { cosignRoutes, DEFAULT_INTERNAL_BODY_BYTES } from "./cosign.ts";
import { healthRoutes } from "./health.ts";
import type { PendingFeed } from "./pending.ts";
import { pendingRoutes } from "./pending.ts";
import type { PoolIdentity } from "./result.ts";

export type VerifierAppDeps = CosignDeps & {
  readonly feed: PendingFeed;
  readonly pool?: PoolIdentity | undefined;
  readonly keepAliveMs?: number | undefined;
  readonly internalBodyBytes?: number | undefined;
};

export const createVerifierApp = (deps: VerifierAppDeps) => {
  const internalBodyBytes = deps.internalBodyBytes ?? DEFAULT_INTERNAL_BODY_BYTES;
  return createServiceApp()
    .route("/", healthRoutes({ nodeId: deps.nodeId, lastNonce: deps.signer.lastNonce }))
    .route("/", cosignRoutes(deps, internalBodyBytes))
    .route("/", pendingRoutes(deps, internalBodyBytes));
};
