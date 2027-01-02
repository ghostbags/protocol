import { createServiceApp } from "../shared/http.ts";
import type { CosignDeps } from "./cosign.ts";
import { cosignRoutes, DEFAULT_INTERNAL_BODY_BYTES } from "./cosign.ts";
import { healthRoutes } from "./health.ts";
import type { PendingFeed } from "./pending.ts";
import { pendingRoutes } from "./pending.ts";
import type { PoolIdentity } from "./result.ts";
import type { VerifyRouteDeps } from "./verify-route.ts";
import { verifyRoutes } from "./verify-route.ts";

export type VerifyAppDeps = VerifyRouteDeps & {
  readonly maxBodyBytes: number;
};

export type VerifierAppDeps = CosignDeps & {
  readonly feed: PendingFeed;
  readonly pool?: PoolIdentity | undefined;
  readonly keepAliveMs?: number | undefined;
  readonly verify?: VerifyAppDeps;
  readonly internalBodyBytes?: number | undefined;
  readonly healthy?: (() => boolean) | undefined;
};

const alwaysHealthy = (): boolean => true;

export const createVerifierApp = (deps: VerifierAppDeps) => {
  const internalBodyBytes = deps.internalBodyBytes ?? DEFAULT_INTERNAL_BODY_BYTES;
  const app = createServiceApp()
    .route(
      "/",
      healthRoutes({
        nodeId: deps.nodeId,
        lastNonce: deps.signer.lastNonce,
        healthy: deps.healthy ?? alwaysHealthy,
      }),
    )
    .route("/", cosignRoutes(deps, internalBodyBytes))
    .route("/", pendingRoutes(deps, internalBodyBytes));
  return deps.verify === undefined
    ? app
    : app.route("/", verifyRoutes(deps.verify, deps.verify.maxBodyBytes));
};
