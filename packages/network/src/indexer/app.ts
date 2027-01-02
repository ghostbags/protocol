import { createServiceApp } from "../shared/http.ts";
import type { BundleRouteDeps } from "./bundle-route.ts";
import { bundleRoutes } from "./bundle-route.ts";
import type { IndexerHealthDeps } from "./health.ts";
import { indexerHealthRoutes } from "./health.ts";
import type { NotesRouteDeps } from "./notes-route.ts";
import { notesRoutes } from "./notes-route.ts";

export type IndexerAppDeps = IndexerHealthDeps & BundleRouteDeps & NotesRouteDeps;

export const createIndexerApp = (deps: IndexerAppDeps) =>
  createServiceApp()
    .route("/", indexerHealthRoutes(deps))
    .route("/", bundleRoutes(deps))
    .route("/", notesRoutes(deps));
