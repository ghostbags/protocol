import type { ResultKind, SignedResultFields } from "@ghostbags/crypto";
import { RESULT_KINDS } from "@ghostbags/crypto";
import { Result, TaggedError } from "better-result";
import type { Hex } from "viem";
import { isHex } from "viem";
import type { NodeId } from "./config.ts";
import type { Json, ResultRequest } from "./result.ts";
import type { NodeSignature } from "./signer.ts";

export type WireFields = {
  readonly chainId: string;
  readonly pool: Hex;
  readonly kind: ResultKind;
  readonly proofHash: Hex;
  readonly publicData: Hex;
  readonly oldRoot: Hex;
  readonly newRoot: Hex;
  readonly nonce: string;
};

export type LeaderSignature = {
  readonly nodeId: NodeId;
  readonly signature: Hex;
};

export type CosignRequest = {
  readonly request: ResultRequest;
  readonly fields: SignedResultFields;
  readonly leader: LeaderSignature;
};

export type WireCosignRequest = {
  readonly request: ResultRequest;
  readonly fields: WireFields;
  readonly leader: LeaderSignature;
};

export type WireNodeSignature = {
  readonly nodeId: NodeId;
  readonly nonce: string;
  readonly digest: Hex;
  readonly signature: Hex;
};

export class CosignRequestFormatError extends TaggedError("CosignRequestFormatError")<{
  message: string;
}> {}

const DECIMAL_PATTERN = /^(?:0|[1-9][0-9]*)$/;

const isObject = (value: unknown): value is object =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isJson = (value: unknown): value is Json =>
  value === null ||
  typeof value === "string" ||
  typeof value === "boolean" ||
  (typeof value === "number" && Number.isFinite(value)) ||
  (Array.isArray(value) && value.every(isJson)) ||
  (isObject(value) && Object.values(value).every(isJson));

const isStrictHex = (value: unknown): value is Hex =>
  typeof value === "string" && isHex(value, { strict: true });

const isDecimal = (value: unknown): value is string =>
  typeof value === "string" && DECIMAL_PATTERN.test(value);

const isNodeId = (value: unknown): value is NodeId => value === 1 || value === 2 || value === 3;

const isResultKind = (value: unknown): value is ResultKind =>
  RESULT_KINDS.some((kind) => kind === value);

const decodeRequest = (value: unknown): ResultRequest | undefined =>
  isObject(value) &&
  "kind" in value &&
  isResultKind(value.kind) &&
  "input" in value &&
  isJson(value.input)
    ? { kind: value.kind, input: value.input }
    : undefined;

export const encodeFields = (fields: SignedResultFields): WireFields => ({
  ...fields,
  chainId: fields.chainId.toString(),
  nonce: fields.nonce.toString(),
});

export const decodeFields = (value: unknown): SignedResultFields | undefined =>
  isObject(value) &&
  "chainId" in value &&
  isDecimal(value.chainId) &&
  "pool" in value &&
  isStrictHex(value.pool) &&
  "kind" in value &&
  isResultKind(value.kind) &&
  "proofHash" in value &&
  isStrictHex(value.proofHash) &&
  "publicData" in value &&
  isStrictHex(value.publicData) &&
  "oldRoot" in value &&
  isStrictHex(value.oldRoot) &&
  "newRoot" in value &&
  isStrictHex(value.newRoot) &&
  "nonce" in value &&
  isDecimal(value.nonce)
    ? {
        chainId: BigInt(value.chainId),
        pool: value.pool,
        kind: value.kind,
        proofHash: value.proofHash,
        publicData: value.publicData,
        oldRoot: value.oldRoot,
        newRoot: value.newRoot,
        nonce: BigInt(value.nonce),
      }
    : undefined;

const decodeLeader = (value: unknown): LeaderSignature | undefined =>
  isObject(value) &&
  "nodeId" in value &&
  isNodeId(value.nodeId) &&
  "signature" in value &&
  isStrictHex(value.signature)
    ? { nodeId: value.nodeId, signature: value.signature }
    : undefined;

export const encodeCosignRequest = (cosign: CosignRequest): WireCosignRequest => ({
  ...cosign,
  fields: encodeFields(cosign.fields),
});

export const decodeCosignRequest = (
  value: unknown,
): Result<CosignRequest, CosignRequestFormatError> => {
  const request = isObject(value) && "request" in value ? decodeRequest(value.request) : undefined;
  const fields = isObject(value) && "fields" in value ? decodeFields(value.fields) : undefined;
  const leader = isObject(value) && "leader" in value ? decodeLeader(value.leader) : undefined;
  return request !== undefined && fields !== undefined && leader !== undefined
    ? Result.ok({ request, fields, leader })
    : Result.err(
        new CosignRequestFormatError({
          message:
            "A co-sign request needs a request with kind and input, the result fields and the Leader signature.",
        }),
      );
};

export const encodeNodeSignature = (signed: NodeSignature): WireNodeSignature => ({
  nodeId: signed.nodeId,
  nonce: signed.nonce.toString(),
  digest: signed.digest,
  signature: signed.signature,
});

export const decodeNodeSignature = (value: unknown): NodeSignature | undefined =>
  isObject(value) &&
  "nodeId" in value &&
  isNodeId(value.nodeId) &&
  "nonce" in value &&
  isDecimal(value.nonce) &&
  "digest" in value &&
  isStrictHex(value.digest) &&
  "signature" in value &&
  isStrictHex(value.signature)
    ? {
        nodeId: value.nodeId,
        nonce: BigInt(value.nonce),
        digest: value.digest,
        signature: value.signature,
      }
    : undefined;
