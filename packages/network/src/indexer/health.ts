import type { HealthStatus } from "../shared/health.ts";
import { healthRoute, healthStatus } from "../shared/health.ts";
import type { Hex } from "viem";
import type { NoteIndex } from "./notes.ts";

export type IndexerNotesHealth = {
  readonly status: NoteIndex["status"];
  readonly noteCount: number;
  readonly root: Hex;
};

export type IndexerHealth = {
  readonly service: "indexer";
  readonly status: HealthStatus;
  readonly directoryBlock: string | null;
  readonly poolBlock: string | null;
  readonly notes: IndexerNotesHealth | null;
};

export type IndexerHealthDeps = {
  readonly directoryBlock: () => bigint | undefined;
  readonly poolBlock: () => bigint | undefined;
  readonly notes: () => NoteIndex | undefined;
};

const blockText = (block: bigint | undefined): string | null =>
  block === undefined ? null : block.toString();

const notesHealth = (notes: NoteIndex | undefined): IndexerNotesHealth | null =>
  notes === undefined
    ? null
    : { status: notes.status, noteCount: notes.notes.length, root: notes.root };

export const indexerHealth = (deps: IndexerHealthDeps): IndexerHealth => {
  const notes = deps.notes();
  return {
    service: "indexer",
    status: healthStatus(notes?.status !== "diverged"),
    directoryBlock: blockText(deps.directoryBlock()),
    poolBlock: blockText(deps.poolBlock()),
    notes: notesHealth(notes),
  };
};

export const indexerHealthRoutes = (deps: IndexerHealthDeps) =>
  healthRoute(() => indexerHealth(deps));
