import type { ProverWorker, WorkerProver } from "./types.ts";

export type WorkerProverOptions = {
  readonly wasm?: Uint8Array | string;
};

export const workerProver = (
  worker: ProverWorker,
  options: WorkerProverOptions = {},
): WorkerProver =>
  options.wasm === undefined
    ? { type: "worker", worker }
    : { type: "worker", worker, wasm: options.wasm };
