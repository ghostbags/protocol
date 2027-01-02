import type { SignedResultFields } from "@ghostbags/crypto";
import { Result, TaggedError } from "better-result";
import type { Hex } from "viem";
import { bytesToHex, isHex } from "viem";
import type { Committee, NodeId } from "../verifier/config.ts";
import { committeeKey, COMMITTEE_SIZE } from "../verifier/config.ts";
import type { CommitteeResult } from "../verifier/result.ts";
import type { WireFields } from "../verifier/wire.ts";
import { decodeFields, encodeFields } from "../verifier/wire.ts";

export type PendingSignature = {
  readonly nodeId: NodeId;
  readonly publicKey: Hex;
  readonly signature: Hex;
};

export type PendingResult = {
  readonly fields: SignedResultFields;
  readonly digest: Hex;
  readonly signatures: ReadonlyArray<PendingSignature>;
};

export type WirePendingResult = {
  readonly fields: WireFields;
  readonly digest: Hex;
  readonly signatures: ReadonlyArray<PendingSignature>;
};

export const PENDING_EVENT = "result";

export class PendingResultFormatError extends TaggedError("PendingResultFormatError")<{
  message: string;
}> {}

export const toPendingResult = (committee: Committee, result: CommitteeResult): PendingResult => ({
  fields: result.fields,
  digest: result.digest,
  signatures: result.signatures.map((signed) => ({
    nodeId: signed.nodeId,
    publicKey: bytesToHex(committeeKey(committee, signed.nodeId)),
    signature: signed.signature,
  })),
});

export const encodePendingResult = (result: PendingResult): WirePendingResult => ({
  ...result,
  fields: encodeFields(result.fields),
});

const isObject = (value: unknown): value is object =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isStrictHex = (value: unknown): value is Hex =>
  typeof value === "string" && isHex(value, { strict: true });

const isNodeId = (value: unknown): value is NodeId => value === 1 || value === 2 || value === 3;

const decodeSignature = (value: unknown): PendingSignature | undefined =>
  isObject(value) &&
  "nodeId" in value &&
  isNodeId(value.nodeId) &&
  "publicKey" in value &&
  isStrictHex(value.publicKey) &&
  "signature" in value &&
  isStrictHex(value.signature)
    ? { nodeId: value.nodeId, publicKey: value.publicKey, signature: value.signature }
    : undefined;

const decodeSignatures = (value: unknown): ReadonlyArray<PendingSignature> | undefined => {
  if (!Array.isArray(value) || value.length === 0 || value.length > COMMITTEE_SIZE) {
    return undefined;
  }
  const signatures = value.map(decodeSignature);
  return signatures.every((signed): signed is PendingSignature => signed !== undefined)
    ? signatures
    : undefined;
};

export const decodePendingResult = (
  value: unknown,
): Result<PendingResult, PendingResultFormatError> => {
  const fields = isObject(value) && "fields" in value ? decodeFields(value.fields) : undefined;
  const digest = isObject(value) && "digest" in value ? value.digest : undefined;
  const signatures =
    isObject(value) && "signatures" in value ? decodeSignatures(value.signatures) : undefined;
  return fields !== undefined && isStrictHex(digest) && signatures !== undefined
    ? Result.ok({ fields, digest, signatures })
    : Result.err(
        new PendingResultFormatError({
          message: `A pending result needs the result fields, the digest and 1 to ${COMMITTEE_SIZE} signatures with node id, public key and signature.`,
        }),
      );
};
