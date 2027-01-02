import type { ProverWorker, WorkerProver } from "./types.ts";

export const DEFAULT_PROVER_TIMEOUT_MS = 120_000;

export type WorkerProverOptions = {
  readonly wasm?: Uint8Array | string;
  readonly timeoutMs?: number;
};

export const workerProver = (
  worker: ProverWorker,
  options: WorkerProverOptions = {},
): WorkerProver => {
  const timeoutMs = options.timeoutMs ?? DEFAULT_PROVER_TIMEOUT_MS;
  return options.wasm === undefined
    ? { type: "worker", worker, timeoutMs }
    : { type: "worker", worker, wasm: options.wasm, timeoutMs };
};
