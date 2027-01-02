import { createServiceApp } from "../shared/http.ts";
import type { ProofRouteDeps } from "./proof-route.ts";
import { proofRoutes } from "./proof-route.ts";

export type ArchiveAppDeps = ProofRouteDeps;

export const createArchiveApp = (deps: ArchiveAppDeps) =>
  createServiceApp().route("/", proofRoutes(deps));
