import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { panic, Result, TaggedError } from "better-result";
import { bytesToHex } from "viem";
import { readBytes, readBytesList, readHttpUrl, readInteger, readString } from "../shared/env.ts";
import type { Env, EnvError } from "../shared/env.ts";
import { readListenConfig } from "../shared/http.ts";
import type { ListenConfig } from "../shared/http.ts";

export const COMMITTEE_SIZE = 3;
export const ML_DSA_65_SEED_BYTES = 32;
export const ML_DSA_65_PUBLIC_KEY_BYTES = 1952;

export type NodeId = 1 | 2 | 3;

export type Committee = readonly [Uint8Array, Uint8Array, Uint8Array];

export type NodeKey = {
  readonly publicKey: Uint8Array;
  readonly secretKey: Uint8Array;
};

export type VerifierConfig = NodeKey & {
  readonly nodeId: NodeId;
  readonly committee: Committee;
  readonly rpcUrl: string;
  readonly http: ListenConfig;
  readonly nonceFile: string;
};

export class NodeKeyNotInCommitteeError extends TaggedError("NodeKeyNotInCommitteeError")<{
  nodeId: NodeId;
  message: string;
}> {}

export type VerifierConfigError = EnvError | NodeKeyNotInCommitteeError;

export const VERIFIER_ENV = {
  nodeId: "VERIFIER_NODE_ID",
  key: "VERIFIER_MLDSA_KEY",
  committee: "VERIFIER_COMMITTEE_PUBLIC_KEYS",
  nonceFile: "VERIFIER_NONCE_FILE",
  rpcUrl: "RPC_URL",
} as const;

const isNodeId = (value: number): value is NodeId => value === 1 || value === 2 || value === 3;

const readNodeId = (env: Env): Result<NodeId, EnvError> =>
  readInteger(env, VERIFIER_ENV.nodeId, 1, COMMITTEE_SIZE).map((value) =>
    isNodeId(value) ? value : panic(`readInteger returned ${value} outside 1 to 3.`),
  );

const toCommittee = (keys: ReadonlyArray<Uint8Array>): Committee => {
  const [first, second, third] = keys;
  return first !== undefined && second !== undefined && third !== undefined
    ? [first, second, third]
    : panic("readBytesList returned fewer than 3 committee keys.");
};

const readCommittee = (env: Env): Result<Committee, EnvError> =>
  readBytesList(env, VERIFIER_ENV.committee, COMMITTEE_SIZE, ML_DSA_65_PUBLIC_KEY_BYTES).map(
    toCommittee,
  );

export const nodeKeyFromSeed = (seed: Uint8Array): NodeKey =>
  Result.try(() => ml_dsa65.keygen(seed)).match({
    ok: ({ publicKey, secretKey }) => ({ publicKey, secretKey }),
    err: (error) => panic("ML-DSA-65 key generation failed for a 32-byte seed.", error.cause),
  });

const readNodeKey = (env: Env): Result<NodeKey, EnvError> =>
  readBytes(env, VERIFIER_ENV.key, ML_DSA_65_SEED_BYTES).map(nodeKeyFromSeed);

export const committeeKey = (committee: Committee, nodeId: NodeId): Uint8Array =>
  committee[nodeId - 1] ?? panic(`The committee has no key for node ${nodeId}.`);

const checkInCommittee = (
  nodeId: NodeId,
  key: NodeKey,
  committee: Committee,
): Result<NodeKey, NodeKeyNotInCommitteeError> =>
  bytesToHex(committeeKey(committee, nodeId)) === bytesToHex(key.publicKey)
    ? Result.ok(key)
    : Result.err(
        new NodeKeyNotInCommitteeError({
          nodeId,
          message: `The public key of ${VERIFIER_ENV.key} is not committee key ${nodeId} in ${VERIFIER_ENV.committee}.`,
        }),
      );

export const loadVerifierConfig = (env: Env): Result<VerifierConfig, VerifierConfigError> =>
  Result.gen(function* () {
    const nodeId = yield* readNodeId(env);
    const nodeKey = yield* readNodeKey(env);
    const committee = yield* readCommittee(env);
    const key = yield* checkInCommittee(nodeId, nodeKey, committee);
    const rpcUrl = yield* readHttpUrl(env, VERIFIER_ENV.rpcUrl);
    const http = yield* readListenConfig(env);
    const nonceFile = yield* readString(env, VERIFIER_ENV.nonceFile);
    return Result.ok({ ...key, nodeId, committee, rpcUrl, http, nonceFile });
  });
