import { Hono } from "hono";

export type IndexerHealth = {
  readonly service: "indexer";
  readonly status: "ok";
  readonly directoryBlock: string | null;
};

export type IndexerHealthDeps = {
  readonly directoryBlock: () => bigint | undefined;
};

export const indexerHealth = (directoryBlock: bigint | undefined): IndexerHealth => ({
  service: "indexer",
  status: "ok",
  directoryBlock: directoryBlock === undefined ? null : directoryBlock.toString(),
});

export const indexerHealthRoutes = (deps: IndexerHealthDeps) =>
  new Hono().get("/health", (c) => c.json(indexerHealth(deps.directoryBlock())));
