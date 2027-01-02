import { createServiceApp } from "../shared/http.ts";
import type { PublicCopy } from "./health.ts";
import { archiveHealthRoutes } from "./health.ts";
import type { ProofRouteDeps } from "./proof-route.ts";
import { proofRoutes } from "./proof-route.ts";

export type ArchiveAppDeps = ProofRouteDeps & {
  readonly publicUrls?: ReadonlyArray<string | undefined>;
};

const publicCopies = (deps: ArchiveAppDeps): ReadonlyArray<PublicCopy> =>
  deps.copies.map((store, index) => ({ store, publicUrl: deps.publicUrls?.[index] }));

export const createArchiveApp = (deps: ArchiveAppDeps) =>
  createServiceApp()
    .route("/", archiveHealthRoutes({ publicCopies: publicCopies(deps) }))
    .route("/", proofRoutes(deps));
