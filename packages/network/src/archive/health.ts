import type { HealthStatus } from "../shared/health.ts";
import { healthRoute } from "../shared/health.ts";
import type { ProofStore } from "./store.ts";

export type ArchiveCopyHealth = {
  readonly copy: number;
  readonly kind: ProofStore["kind"];
  readonly publicUrl: string | null;
};

export type ArchiveHealth = {
  readonly service: "archive";
  readonly status: HealthStatus;
  readonly copies: ReadonlyArray<ArchiveCopyHealth>;
};

export type PublicCopy = {
  readonly store: ProofStore;
  readonly publicUrl: string | undefined;
};

export type ArchiveHealthDeps = {
  readonly publicCopies: ReadonlyArray<PublicCopy>;
};

export const archiveHealth = (deps: ArchiveHealthDeps): ArchiveHealth => ({
  service: "archive",
  status: "ok",
  copies: deps.publicCopies.map(({ store, publicUrl }, index) => ({
    copy: index + 1,
    kind: store.kind,
    publicUrl: publicUrl ?? null,
  })),
});

export const archiveHealthRoutes = (deps: ArchiveHealthDeps) =>
  healthRoute(() => archiveHealth(deps));
