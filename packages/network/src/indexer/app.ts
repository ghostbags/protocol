import { createServiceApp } from "../shared/http.ts";
import type { BundleRouteDeps } from "./bundle-route.ts";
import { bundleRoutes } from "./bundle-route.ts";
import type { IndexerHealthDeps } from "./health.ts";
import { indexerHealthRoutes } from "./health.ts";

export type IndexerAppDeps = IndexerHealthDeps & BundleRouteDeps;

export const createIndexerApp = (deps: IndexerAppDeps) =>
  createServiceApp().route("/", indexerHealthRoutes(deps)).route("/", bundleRoutes(deps));
