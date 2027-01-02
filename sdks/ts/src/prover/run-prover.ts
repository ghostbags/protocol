import { proveTransfer } from "@ghostbags/crypto";
import type { TransferProof, TransferWitness } from "@ghostbags/crypto";
import { Result } from "better-result";
import type { ProverTimeoutError } from "../errors/prover-timeout-error.ts";
import { ProverWorkerError } from "../errors/prover-worker-error.ts";
import { proveInWorker } from "../shell/prove-in-worker.ts";
import type { WorkerProveError } from "./prover-messages.ts";
import type { Prover } from "./types.ts";

export type RunProverError = WorkerProveError | ProverTimeoutError;

export const runProver = (
  prover: Prover,
  witness: TransferWitness,
  entropy: Uint8Array,
): Promise<Result<TransferProof, RunProverError>> => {
  switch (prover.type) {
    case "local":
      return Promise.resolve(proveTransfer(witness, entropy));
    case "worker":
      return proveInWorker(prover, witness, entropy);
    default: {
      const unknown: never = prover;
      return Promise.resolve(
        Result.err(new ProverWorkerError({ message: `Unknown prover ${String(unknown)}.` })),
      );
    }
  }
};
