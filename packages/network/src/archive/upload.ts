import { resultDigest } from "@ghostbags/crypto";
import { Result, TaggedError } from "better-result";
import type { Hex } from "viem";
import { hexToBytes, isHex, keccak256 } from "viem";
import type { PendingResult, WirePendingResult } from "../shared/pending-result.ts";
import { decodePendingResult } from "../shared/pending-result.ts";
import type { Committee, NodeId } from "../verifier/config.ts";
import { committeeKey, SIGNATURE_THRESHOLD } from "../verifier/config.ts";
import { verifyNodeSignature } from "../verifier/signer.ts";

export type WireProofUpload = {
  readonly proof: Hex;
  readonly result: WirePendingResult;
};

export type ProofUpload = {
  readonly proof: Uint8Array;
  readonly result: PendingResult;
};

export type UploadLimits = {
  readonly committee: Committee;
  readonly maxProofBytes: number;
};

export class BadUploadError extends TaggedError("BadUploadError")<{ message: string }> {}

export class UploadTooLargeError extends TaggedError("UploadTooLargeError")<{
  bytes: number;
  maxBytes: number;
  message: string;
}> {}

export class ProofHashMismatchError extends TaggedError("ProofHashMismatchError")<{
  proofHash: Hex;
  message: string;
}> {}

export class NotTransactError extends TaggedError("NotTransactError")<{ message: string }> {}

export class NotSignedByCommitteeError extends TaggedError("NotSignedByCommitteeError")<{
  signers: ReadonlyArray<NodeId>;
  threshold: number;
  message: string;
}> {}

export type UploadError =
  | BadUploadError
  | UploadTooLargeError
  | ProofHashMismatchError
  | NotTransactError
  | NotSignedByCommitteeError;

const BAD_UPLOAD = new BadUploadError({
  message:
    "An upload needs the proof as 0x and then hex, and the signed result of the Committee for this proof.",
});

const isObject = (value: unknown): value is object =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const proofHex = (value: unknown): Hex | undefined =>
  isObject(value) &&
  "proof" in value &&
  typeof value.proof === "string" &&
  value.proof.length > 2 &&
  isHex(value.proof, { strict: true })
    ? value.proof
    : undefined;

const decodeUpload = (value: unknown): Result<ProofUpload, BadUploadError> => {
  const proof = proofHex(value);
  if (proof === undefined || !isObject(value) || !("result" in value)) {
    return Result.err(BAD_UPLOAD);
  }
  return decodePendingResult(value.result)
    .map((result) => ({ proof: hexToBytes(proof), result }))
    .mapError(() => BAD_UPLOAD);
};

const checkSize = (
  limits: UploadLimits,
  upload: ProofUpload,
): Result<ProofUpload, UploadTooLargeError> =>
  upload.proof.length <= limits.maxProofBytes
    ? Result.ok(upload)
    : Result.err(
        new UploadTooLargeError({
          bytes: upload.proof.length,
          maxBytes: limits.maxProofBytes,
          message: `The proof has ${upload.proof.length} bytes, and the archive takes at most ${limits.maxProofBytes}.`,
        }),
      );

const checkKind = (upload: ProofUpload): Result<ProofUpload, NotTransactError> =>
  upload.result.fields.kind === "transact"
    ? Result.ok(upload)
    : Result.err(
        new NotTransactError({
          message: "The archive keeps the proofs of transact results only.",
        }),
      );

const checkHash = (
  proofHash: Hex,
  upload: ProofUpload,
): Result<ProofUpload, ProofHashMismatchError> =>
  keccak256(upload.proof) === proofHash &&
  upload.result.fields.proofHash.toLowerCase() === proofHash
    ? Result.ok(upload)
    : Result.err(
        new ProofHashMismatchError({
          proofHash,
          message: `The keccak256 of the proof and the proof hash of the signed result must both be ${proofHash}.`,
        }),
      );

const validSigners = (committee: Committee, digest: Hex, upload: ProofUpload) =>
  [...new Set(upload.result.signatures.map((signed) => signed.nodeId))].filter((nodeId) =>
    upload.result.signatures.some(
      (signed) =>
        signed.nodeId === nodeId &&
        verifyNodeSignature(committeeKey(committee, nodeId), digest, signed.signature),
    ),
  );

const notSigned = (signers: ReadonlyArray<NodeId>): NotSignedByCommitteeError =>
  new NotSignedByCommitteeError({
    signers,
    threshold: SIGNATURE_THRESHOLD,
    message: `The result must have valid signatures of ${SIGNATURE_THRESHOLD} Committee nodes for its fields, and it has ${signers.length}.`,
  });

const checkSignatures = (
  committee: Committee,
  upload: ProofUpload,
): Result<ProofUpload, NotSignedByCommitteeError> =>
  resultDigest(upload.result.fields)
    .mapError(() => notSigned([]))
    .andThen((digest) => {
      const signers = validSigners(committee, digest, upload);
      return signers.length >= SIGNATURE_THRESHOLD
        ? Result.ok(upload)
        : Result.err(notSigned(signers));
    });

export const checkUpload = (
  limits: UploadLimits,
  proofHash: Hex,
  body: unknown,
): Result<ProofUpload, UploadError> =>
  Result.gen(function* () {
    const upload = yield* decodeUpload(body);
    yield* checkSize(limits, upload);
    yield* checkKind(upload);
    yield* checkHash(proofHash, upload);
    return checkSignatures(limits.committee, upload);
  });
