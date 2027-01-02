import type { Result } from "better-result";
import { TaggedError } from "better-result";
import type { Hex } from "viem";

export type StoreOperation = "read" | "write";

export class ProofStoreError extends TaggedError("ProofStoreError")<{
  store: string;
  operation: StoreOperation;
  message: string;
  cause: unknown;
}> {}

export type ProofStore = {
  readonly kind: "directory" | "s3";
  readonly location: string;
  readonly put: (proofHash: Hex, proof: Uint8Array) => Promise<Result<void, ProofStoreError>>;
  readonly get: (proofHash: Hex) => Promise<Result<Uint8Array | undefined, ProofStoreError>>;
};

export const PROOF_KEY_PREFIX = "proof";
export const PROOF_CONTENT_TYPE = "application/octet-stream";
export const PROOF_CACHE_CONTROL = "public, max-age=31536000, immutable";

export const proofKey = (proofHash: Hex): string =>
  `${PROOF_KEY_PREFIX}/${proofHash.toLowerCase()}`;

export const storeError = (
  store: Readonly<Pick<ProofStore, "kind" | "location">>,
  operation: StoreOperation,
  cause: unknown,
): ProofStoreError =>
  new ProofStoreError({
    store: `${store.kind} ${store.location}`,
    operation,
    message: `The ${store.kind} copy at ${store.location} cannot ${operation} the proof.`,
    cause,
  });
