import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { panic, Result, TaggedError } from "better-result";
import { bytesToHex } from "viem";
import {
  readBytes,
  readBytesList,
  readHttpUrl,
  readHttpUrlList,
  readInteger,
  readOptionalInteger,
  readString,
} from "../shared/env.ts";
import type { Env, EnvError } from "../shared/env.ts";
import { readClientIpSource } from "../shared/client-ip.ts";
import type { ClientIpSource } from "../shared/client-ip.ts";
import { readListenConfig } from "../shared/http.ts";
import type { ListenConfig } from "../shared/http.ts";

export const COMMITTEE_SIZE = 3;
export const SIGNATURE_THRESHOLD = 2;
export const ML_DSA_65_SEED_BYTES = 32;
export const ML_DSA_65_PUBLIC_KEY_BYTES = 1952;

export type NodeId = 1 | 2 | 3;

export type Committee = readonly [Uint8Array, Uint8Array, Uint8Array];

export type NodeUrls = readonly [string, string, string];

export const DEFAULT_LEADER_ID: NodeId = 1;
export const DEFAULT_COSIGN_TIMEOUT_MS = 5000;
export const MAX_COSIGN_TIMEOUT_MS = 60_000;

export type NodeKey = {
  readonly publicKey: Uint8Array;
  readonly secretKey: Uint8Array;
};

export type VerifierConfig = NodeKey & {
  readonly nodeId: NodeId;
  readonly leaderId: NodeId;
  readonly committee: Committee;
  readonly nodeUrls: NodeUrls;
  readonly cosignTimeoutMs: number;
  readonly rpcUrl: string;
  readonly http: ListenConfig;
  readonly nonceFile: string;
  readonly clientIp: ClientIpSource;
};

export class NodeKeyNotInCommitteeError extends TaggedError("NodeKeyNotInCommitteeError")<{
  nodeId: NodeId;
  message: string;
}> {}

export type VerifierConfigError = EnvError | NodeKeyNotInCommitteeError;

export const VERIFIER_ENV = {
  nodeId: "VERIFIER_NODE_ID",
  leaderId: "VERIFIER_LEADER_ID",
  nodeUrls: "VERIFIER_NODE_URLS",
  cosignTimeoutMs: "VERIFIER_COSIGN_TIMEOUT_MS",
  key: "VERIFIER_MLDSA_KEY",
  committee: "VERIFIER_COMMITTEE_PUBLIC_KEYS",
  nonceFile: "VERIFIER_NONCE_FILE",
  rpcUrl: "RPC_URL",
} as const;

const isNodeId = (value: number): value is NodeId => value === 1 || value === 2 || value === 3;

const toNodeId = (value: number): NodeId =>
  isNodeId(value) ? value : panic(`The env reader returned node ${value} outside 1 to 3.`);

const readNodeId = (env: Env): Result<NodeId, EnvError> =>
  readInteger(env, VERIFIER_ENV.nodeId, 1, COMMITTEE_SIZE).map(toNodeId);

const readLeaderId = (env: Env): Result<NodeId, EnvError> =>
  readOptionalInteger(env, VERIFIER_ENV.leaderId, 1, COMMITTEE_SIZE, DEFAULT_LEADER_ID).map(
    toNodeId,
  );

const toTriple = <T>(items: ReadonlyArray<T>, what: string): readonly [T, T, T] => {
  const [first, second, third] = items;
  return first !== undefined && second !== undefined && third !== undefined
    ? [first, second, third]
    : panic(`The env reader returned fewer than 3 ${what}.`);
};

const toCommittee = (keys: ReadonlyArray<Uint8Array>): Committee =>
  toTriple(keys, "committee keys");

const readNodeUrls = (env: Env): Result<NodeUrls, EnvError> =>
  readHttpUrlList(env, VERIFIER_ENV.nodeUrls, COMMITTEE_SIZE).map((urls) =>
    toTriple(urls, "node URLs"),
  );

const readCosignTimeout = (env: Env): Result<number, EnvError> =>
  readOptionalInteger(
    env,
    VERIFIER_ENV.cosignTimeoutMs,
    1,
    MAX_COSIGN_TIMEOUT_MS,
    DEFAULT_COSIGN_TIMEOUT_MS,
  );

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
    const leaderId = yield* readLeaderId(env);
    const nodeUrls = yield* readNodeUrls(env);
    const cosignTimeoutMs = yield* readCosignTimeout(env);
    const rpcUrl = yield* readHttpUrl(env, VERIFIER_ENV.rpcUrl);
    const http = yield* readListenConfig(env);
    const nonceFile = yield* readString(env, VERIFIER_ENV.nonceFile);
    const clientIp = yield* readClientIpSource(env);
    return Result.ok({
      ...key,
      nodeId,
      leaderId,
      committee,
      nodeUrls,
      cosignTimeoutMs,
      rpcUrl,
      http,
      nonceFile,
      clientIp,
    });
  });
