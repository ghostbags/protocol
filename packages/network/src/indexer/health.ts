import { Hono } from "hono";
import type { Hex } from "viem";
import type { NoteIndex } from "./notes.ts";

export type IndexerNotesHealth = {
  readonly status: NoteIndex["status"];
  readonly noteCount: number;
  readonly root: Hex;
};

export type IndexerHealth = {
  readonly service: "indexer";
  readonly status: "ok";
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

export const indexerHealth = (deps: IndexerHealthDeps): IndexerHealth => ({
  service: "indexer",
  status: "ok",
  directoryBlock: blockText(deps.directoryBlock()),
  poolBlock: blockText(deps.poolBlock()),
  notes: notesHealth(deps.notes()),
});

export const indexerHealthRoutes = (deps: IndexerHealthDeps) =>
  new Hono().get("/health", (c) => c.json(indexerHealth(deps)));
