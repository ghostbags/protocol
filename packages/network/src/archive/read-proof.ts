import { Result, TaggedError } from "better-result";
import type { Hex } from "viem";
import { keccak256 } from "viem";
import type { ProofStore } from "./store.ts";

export type FoundProof = {
  readonly copy: number;
  readonly proof: Uint8Array;
};

export class ProofNotFoundError extends TaggedError("ProofNotFoundError")<{
  proofHash: Hex;
  message: string;
}> {}

export class CopiesUnavailableError extends TaggedError("CopiesUnavailableError")<{
  proofHash: Hex;
  failures: ReadonlyArray<CopyFailure>;
  message: string;
}> {}

export type CopyFailure =
  | { readonly copy: number; readonly reason: "unreadable"; readonly message: string }
  | { readonly copy: number; readonly reason: "wrongHash" };

export type ReadProofError = ProofNotFoundError | CopiesUnavailableError;

type CopyRead =
  | { readonly status: "found"; readonly found: FoundProof }
  | { readonly status: "missing" }
  | { readonly status: "failed"; readonly failure: CopyFailure };

const readCopy = async (store: ProofStore, copy: number, proofHash: Hex): Promise<CopyRead> =>
  (await store.get(proofHash)).match<CopyRead>({
    ok: (proof) => {
      if (proof === undefined) {
        return { status: "missing" };
      }
      return keccak256(proof) === proofHash.toLowerCase()
        ? { status: "found", found: { copy, proof } }
        : { status: "failed", failure: { copy, reason: "wrongHash" } };
    },
    err: (error) => ({
      status: "failed",
      failure: { copy, reason: "unreadable", message: error.message },
    }),
  });

const notFound = (proofHash: Hex, failures: ReadonlyArray<CopyFailure>): ReadProofError =>
  failures.length === 0
    ? new ProofNotFoundError({
        proofHash,
        message: `The archive has no proof with the hash ${proofHash}.`,
      })
    : new CopiesUnavailableError({
        proofHash,
        failures,
        message: `No copy of the archive can serve the proof ${proofHash} now. Try again later.`,
      });

export const readProof = async (
  copies: ReadonlyArray<ProofStore>,
  proofHash: Hex,
  only?: number,
): Promise<Result<FoundProof, ReadProofError>> => {
  const failures: Array<CopyFailure> = [];
  for (const [index, store] of copies.entries()) {
    const copy = index + 1;
    if (only === undefined || only === copy) {
      const read = await readCopy(store, copy, proofHash);
      if (read.status === "found") {
        return Result.ok(read.found);
      }
      if (read.status === "failed") {
        failures.push(read.failure);
      }
    }
  }
  return Result.err(notFound(proofHash, failures));
};
