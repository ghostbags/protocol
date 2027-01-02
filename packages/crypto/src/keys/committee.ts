import { panic, Result, TaggedError } from "better-result";
import { bytesToHex, keccak256 } from "viem";
import type { Hex } from "../vectors/file.ts";
import { ML_DSA_65_SIGNER } from "./ml-dsa-65.ts";
import type { KeyPair } from "./ml-dsa-65.ts";

export const COMMITTEE_SIZE = 3;
export const COMMITTEE_SEED_LENGTH = 32;

export type CommitteeNode = 1 | 2 | 3;

export type CommitteePublicKey = {
  readonly node: CommitteeNode;
  readonly publicKey: Hex;
  readonly keyHash: Hex;
};

export class InvalidCommitteeSizeError extends TaggedError("InvalidCommitteeSizeError")<{
  count: number;
  message: string;
}> {}

export class InvalidCommitteeSeedError extends TaggedError("InvalidCommitteeSeedError")<{
  node: number;
  length: number;
  message: string;
}> {}

export class DuplicateCommitteeKeyError extends TaggedError("DuplicateCommitteeKeyError")<{
  node: number;
  message: string;
}> {}

export type CommitteeKeyError =
  | InvalidCommitteeSizeError
  | InvalidCommitteeSeedError
  | DuplicateCommitteeKeyError;

export const committeeKeyHash = (publicKey: Uint8Array): Hex => keccak256(publicKey);

export const committeeKeyPair = (seed: Uint8Array): KeyPair =>
  Result.try(() => ML_DSA_65_SIGNER.keygen(seed)).match({
    ok: (pair) => pair,
    err: (error) => panic("ML-DSA-65 key generation failed for a 32-byte seed.", error.cause),
  });

const checkSize = (
  seeds: ReadonlyArray<Uint8Array>,
): Result<ReadonlyArray<Uint8Array>, InvalidCommitteeSizeError> =>
  seeds.length === COMMITTEE_SIZE
    ? Result.ok(seeds)
    : Result.err(
        new InvalidCommitteeSizeError({
          count: seeds.length,
          message: `The Committee has ${COMMITTEE_SIZE} nodes, but ${seeds.length} seeds were given.`,
        }),
      );

const checkSeed = (seed: Uint8Array, node: number): Result<Uint8Array, InvalidCommitteeSeedError> =>
  seed.length === COMMITTEE_SEED_LENGTH
    ? Result.ok(seed)
    : Result.err(
        new InvalidCommitteeSeedError({
          node,
          length: seed.length,
          message: `The seed of node ${node} must have ${COMMITTEE_SEED_LENGTH} bytes, but it has ${seed.length}.`,
        }),
      );

const NODES: ReadonlyArray<CommitteeNode> = [1, 2, 3];

const nodeAt = (at: number): CommitteeNode =>
  NODES[at] ?? panic(`A Committee has no node at position ${at}.`);

const publicKeyOf = (node: CommitteeNode, seed: Uint8Array): CommitteePublicKey => {
  const { publicKey } = committeeKeyPair(seed);
  return { node, publicKey: bytesToHex(publicKey), keyHash: committeeKeyHash(publicKey) };
};

const checkDistinct = (
  keys: ReadonlyArray<CommitteePublicKey>,
): Result<ReadonlyArray<CommitteePublicKey>, DuplicateCommitteeKeyError> => {
  const duplicate = keys.find((key, at) =>
    keys.slice(0, at).some((earlier) => earlier.keyHash === key.keyHash),
  );
  return duplicate === undefined
    ? Result.ok(keys)
    : Result.err(
        new DuplicateCommitteeKeyError({
          node: duplicate.node,
          message: `Node ${duplicate.node} has the same key as an earlier node. Each node needs its own seed.`,
        }),
      );
};

export const committeePublicKeys = (
  seeds: ReadonlyArray<Uint8Array>,
): Result<ReadonlyArray<CommitteePublicKey>, CommitteeKeyError> =>
  checkSize(seeds)
    .andThen((checked) => Result.all(checked.map((seed, at) => checkSeed(seed, nodeAt(at)))))
    .map((checked) => checked.map((seed, at) => publicKeyOf(nodeAt(at), seed)))
    .andThen(checkDistinct);
