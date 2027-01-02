import { appendLeaves, EMPTY_NOTE_TREE, noteTreeRoot, shieldCommitment } from "@ghostbags/crypto";
import type { CryptoNotLoadedError, NoteTree } from "@ghostbags/crypto";
import { Result } from "better-result";
import type { Hex } from "viem";
import type { CommittedNotes, CommittedShield, PoolLogs, QueuedShield } from "./pool-logs.ts";

export type ShieldCheck = {
  readonly shieldId: bigint;
  readonly leafIndex: bigint;
  readonly commitment: Hex | undefined;
  readonly recomputed: Hex | undefined;
  readonly matches: boolean;
  readonly memoMatches: boolean;
};

export type NotesCheck = {
  readonly transactionHash: Hex;
  readonly blockNumber: bigint;
  readonly firstLeafIndex: bigint;
  readonly leafIndexMatches: boolean;
  readonly leafCount: number;
  readonly newRoot: Hex;
  readonly recomputedRoot: Hex | undefined;
  readonly rootMatches: boolean;
  readonly shields: ReadonlyArray<ShieldCheck>;
  readonly otherLeaves: number;
  readonly shieldsCoverLeaves: boolean;
  readonly valid: boolean;
};

export type NotesReport = {
  readonly results: ReadonlyArray<NotesCheck>;
  readonly noteCount: number;
  readonly recomputedRoot: Hex;
  readonly currentRoot: Hex;
  readonly currentRootMatches: boolean;
  readonly valid: boolean;
};

export type RecomputeNotesParameters = {
  readonly logs: PoolLogs;
  readonly currentRoot: Hex;
};

const bare = (value: Hex): string => value.slice(2).toLowerCase();

const prefixed = (value: string): Hex => `0x${value.toLowerCase()}`;

const sameHex = (left: Hex, right: Hex): boolean => bare(left) === bare(right);

const appendOnChainLeaves = (
  tree: NoteTree,
  commitments: ReadonlyArray<Hex>,
): Result<NoteTree | undefined, CryptoNotLoadedError> =>
  appendLeaves(tree, commitments.map(bare)).match({
    ok: (next): Result<NoteTree | undefined, CryptoNotLoadedError> => Result.ok(next),
    err: (error): Result<NoteTree | undefined, CryptoNotLoadedError> =>
      error._tag === "CryptoNotLoadedError" ? Result.err(error) : Result.ok(undefined),
  });

const recomputedCommitment = (
  queued: QueuedShield | undefined,
): Result<Hex | undefined, CryptoNotLoadedError> =>
  queued === undefined
    ? Result.ok(undefined)
    : shieldCommitment(queued).match({
        ok: (commitment): Result<Hex | undefined, CryptoNotLoadedError> => Result.ok(commitment),
        err: (error): Result<Hex | undefined, CryptoNotLoadedError> =>
          error._tag === "CryptoNotLoadedError" ? Result.err(error) : Result.ok(undefined),
      });

const shieldCheck =
  (notes: CommittedNotes, queued: ReadonlyArray<QueuedShield>) =>
  (committed: CommittedShield): Result<ShieldCheck, CryptoNotLoadedError> => {
    const shield = queued.find((candidate) => candidate.shieldId === committed.shieldId);
    const at = Number(committed.leafIndex - notes.firstLeafIndex);
    const commitment = notes.commitments[at];
    const memo = notes.memos[at];
    return recomputedCommitment(shield).map((recomputed) => ({
      shieldId: committed.shieldId,
      leafIndex: committed.leafIndex,
      commitment,
      recomputed,
      matches:
        commitment !== undefined && recomputed !== undefined && sameHex(commitment, recomputed),
      memoMatches: memo !== undefined && shield !== undefined && sameHex(memo, shield.memo),
    }));
  };

type Step = { readonly tree: NoteTree; readonly check: NotesCheck };

const recomputeStep = (
  tree: NoteTree,
  notes: CommittedNotes,
  logs: PoolLogs,
): Result<Step, CryptoNotLoadedError> =>
  Result.gen(function* () {
    const next = yield* appendOnChainLeaves(tree, notes.commitments);
    const recomputedRoot = next === undefined ? undefined : prefixed(yield* noteTreeRoot(next));
    const shields = yield* Result.all(
      logs.committed
        .filter((committed) => committed.transactionHash === notes.transactionHash)
        .map(shieldCheck(notes, logs.queued)),
    );
    const leafIndexMatches = notes.firstLeafIndex === BigInt(tree.size);
    const rootMatches = recomputedRoot !== undefined && sameHex(recomputedRoot, notes.newRoot);
    const shieldsCoverLeaves = shields.length === 0 || shields.length === notes.commitments.length;
    const check: NotesCheck = {
      transactionHash: notes.transactionHash,
      blockNumber: notes.blockNumber,
      firstLeafIndex: notes.firstLeafIndex,
      leafIndexMatches,
      leafCount: notes.commitments.length,
      newRoot: notes.newRoot,
      recomputedRoot,
      rootMatches,
      shields,
      otherLeaves: notes.commitments.length - shields.length,
      shieldsCoverLeaves,
      valid:
        leafIndexMatches &&
        rootMatches &&
        shieldsCoverLeaves &&
        shields.every((shield) => shield.matches && shield.memoMatches),
    };
    return Result.ok({ tree: next ?? tree, check });
  });

export const recomputeNotes = (
  parameters: RecomputeNotesParameters,
): Result<NotesReport, CryptoNotLoadedError> =>
  Result.gen(function* () {
    let tree = EMPTY_NOTE_TREE;
    const results: Array<NotesCheck> = [];
    for (const notes of parameters.logs.notes) {
      const step = yield* recomputeStep(tree, notes, parameters.logs);
      tree = step.tree;
      results.push(step.check);
    }
    const recomputedRoot = prefixed(yield* noteTreeRoot(tree));
    const currentRootMatches = sameHex(recomputedRoot, parameters.currentRoot);
    return Result.ok({
      results,
      noteCount: tree.size,
      recomputedRoot,
      currentRoot: parameters.currentRoot,
      currentRootMatches,
      valid: currentRootMatches && results.every((result) => result.valid),
    });
  });
