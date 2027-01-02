import { commitmentFromHidden } from "@orbinum/crypto";
import { Result, TaggedError } from "better-result";
import { decodeAbiParameters, encodeAbiParameters, encodePacked, keccak256 } from "viem";
import { CryptoNotLoadedError } from "../bag/open-bag.ts";
import type { ProofChain, SignedResultFields } from "../digest/result-digest.ts";
import { FIELD_MODULUS, isDigest } from "../field/digest.ts";
import { appendLeaves, noteTreeRoot } from "../tree/note-tree.ts";
import type { AppendLeavesError, NoteTree } from "../tree/note-tree.ts";
import type { Hex } from "../vectors/file.ts";
import { MAX_NOTE_VALUE } from "./shield-note.ts";

const UINT256_MAX = 2n ** 256n - 1n;

export type CommittableShield = {
  readonly shieldId: bigint;
  readonly asset: number;
  readonly netAmount: bigint;
  readonly hiddenOwner: Hex;
  readonly memo: Hex;
};

export type CommitShieldsParameters = ProofChain & {
  readonly nonce: bigint;
  readonly tree: NoteTree;
  readonly shields: ReadonlyArray<CommittableShield>;
};

export type CommitShieldsResult = {
  readonly fields: SignedResultFields;
  readonly commitments: ReadonlyArray<Hex>;
  readonly tree: NoteTree;
};

export type CommitShieldsPublicData = {
  readonly shieldIds: ReadonlyArray<bigint>;
  readonly commitments: ReadonlyArray<Hex>;
  readonly memos: ReadonlyArray<Hex>;
};

export type CommittableShieldField =
  | "shields"
  | "shieldId"
  | "asset"
  | "netAmount"
  | "hiddenOwner"
  | "memo";

export class InvalidCommittableShieldError extends TaggedError("InvalidCommittableShieldError")<{
  shieldId: bigint | undefined;
  field: CommittableShieldField;
  message: string;
}> {}

export class CommitShieldsPublicDataError extends TaggedError("CommitShieldsPublicDataError")<{
  message: string;
  cause: unknown;
}> {}

export type CommitShieldsError =
  | InvalidCommittableShieldError
  | AppendLeavesError
  | CryptoNotLoadedError;

const PUBLIC_DATA_TYPES = [
  { type: "uint256[]" },
  { type: "bytes[]" },
  { type: "bytes[]" },
] as const;

const BYTES_PATTERN = /^0x(?:[0-9a-fA-F]{2})+$/;

export const commitShieldsProofHash = (shieldIds: ReadonlyArray<bigint>): Hex =>
  keccak256(encodePacked(["uint256[]"], [shieldIds]));

export const encodeCommitShieldsPublicData = (data: CommitShieldsPublicData): Hex =>
  encodeAbiParameters(PUBLIC_DATA_TYPES, [data.shieldIds, data.commitments, data.memos]);

export const decodeCommitShieldsPublicData = (
  publicData: Hex,
): Result<CommitShieldsPublicData, CommitShieldsPublicDataError> =>
  Result.try({
    try: () => decodeAbiParameters(PUBLIC_DATA_TYPES, publicData),
    catch: (cause) =>
      new CommitShieldsPublicDataError({
        message:
          "The public data of a commitShields result must be abi.encode(uint256[] shieldIds, bytes[] commitments, bytes[] memos).",
        cause,
      }),
  }).map(([shieldIds, commitments, memos]) => ({ shieldIds, commitments, memos }));

const invalid = (
  shield: Readonly<CommittableShield> | undefined,
  field: CommittableShieldField,
  message: string,
): InvalidCommittableShieldError =>
  new InvalidCommittableShieldError({ shieldId: shield?.shieldId, field, message });

const checkShield = (
  shield: CommittableShield,
): Result<CommittableShield, InvalidCommittableShieldError> => {
  if (shield.shieldId < 1n || shield.shieldId > UINT256_MAX) {
    return Result.err(invalid(shield, "shieldId", "A shield ID is from 1 to 2^256 - 1."));
  }
  if (!Number.isInteger(shield.asset) || shield.asset < 1 || shield.asset >= FIELD_MODULUS) {
    return Result.err(
      invalid(shield, "asset", `An asset is a whole number from 1 to ${FIELD_MODULUS - 1}.`),
    );
  }
  if (shield.netAmount < 1n || shield.netAmount > MAX_NOTE_VALUE) {
    return Result.err(invalid(shield, "netAmount", "A net amount is from 1 to 2^128 - 1."));
  }
  if (!isDigest(shield.hiddenOwner.slice(2).toLowerCase())) {
    return Result.err(
      invalid(
        shield,
        "hiddenOwner",
        "A hidden owner is a digest: 48 bytes, 12 little-endian 32-bit words that are each less than the KoalaBear prime.",
      ),
    );
  }
  return BYTES_PATTERN.test(shield.memo) && shield.memo.length > 4
    ? Result.ok(shield)
    : Result.err(invalid(shield, "memo", "A memo is the memo bytes of the ShieldQueued event."));
};

const checkShields = (
  shields: ReadonlyArray<CommittableShield>,
): Result<ReadonlyArray<CommittableShield>, InvalidCommittableShieldError> =>
  shields.length === 0
    ? Result.err(invalid(undefined, "shields", "A commitShields result has at least 1 shield."))
    : Result.all(shields.map(checkShield));

const notLoaded = (cause: unknown): CryptoNotLoadedError =>
  new CryptoNotLoadedError({
    message:
      "The @orbinum/crypto WASM module is not loaded, so the note commitment cannot be computed. Load the module first.",
    cause,
  });

const commitmentOf = (shield: CommittableShield): Result<string, CryptoNotLoadedError> =>
  Result.try({
    try: () =>
      commitmentFromHidden(
        shield.netAmount.toString(),
        shield.asset,
        shield.hiddenOwner.slice(2).toLowerCase(),
      ),
    catch: notLoaded,
  });

export const shieldCommitment = (
  shield: CommittableShield,
): Result<Hex, InvalidCommittableShieldError | CryptoNotLoadedError> =>
  checkShield(shield)
    .andThen(commitmentOf)
    .map((commitment): Hex => `0x${commitment}`);

const prefixed = (value: string): Hex => `0x${value}`;

export const commitShieldsResult = (
  parameters: CommitShieldsParameters,
): Result<CommitShieldsResult, CommitShieldsError> =>
  Result.gen(function* () {
    const shields = yield* checkShields(parameters.shields);
    const leaves = yield* Result.all(shields.map(commitmentOf));
    const oldRoot = yield* noteTreeRoot(parameters.tree);
    const tree = yield* appendLeaves(parameters.tree, leaves);
    const newRoot = yield* noteTreeRoot(tree);
    const shieldIds = shields.map((shield) => shield.shieldId);
    const commitments = leaves.map(prefixed);
    const fields: SignedResultFields = {
      chainId: parameters.chainId,
      pool: parameters.pool,
      kind: "commitShields",
      proofHash: commitShieldsProofHash(shieldIds),
      publicData: encodeCommitShieldsPublicData({
        shieldIds,
        commitments,
        memos: shields.map((shield) => shield.memo),
      }),
      oldRoot: prefixed(oldRoot),
      newRoot: prefixed(newRoot),
      nonce: parameters.nonce,
    };
    return Result.ok({ fields, commitments, tree });
  });
