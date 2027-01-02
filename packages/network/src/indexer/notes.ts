import { appendLeaves, EMPTY_NOTE_TREE, noteTreeRoot } from "@ghostbags/crypto";
import type { CryptoNotLoadedError, NoteTree } from "@ghostbags/crypto";
import { panic } from "better-result";
import type { Result } from "better-result";
import type { Hex } from "viem";

export type NotesCommittedLog = {
  readonly firstLeafIndex: bigint;
  readonly commitments: ReadonlyArray<Hex>;
  readonly memos: ReadonlyArray<Hex>;
  readonly newRoot: Hex;
  readonly blockNumber: bigint;
  readonly transactionHash: Hex;
};

export type NoteRecord = {
  readonly leafIndex: number;
  readonly commitment: Hex;
  readonly memo: Hex;
  readonly blockNumber: bigint;
  readonly transactionHash: Hex;
};

export type NoteDivergenceReason = "gap" | "conflict" | "shape" | "commitment" | "full" | "root";

export type NoteDivergence = {
  readonly reason: NoteDivergenceReason;
  readonly firstLeafIndex: bigint;
  readonly blockNumber: bigint;
  readonly transactionHash: Hex;
  readonly message: string;
};

type NoteIndexState = {
  readonly tree: NoteTree;
  readonly root: Hex;
  readonly notes: ReadonlyArray<NoteRecord>;
};

export type SyncedNoteIndex = NoteIndexState & { readonly status: "synced" };

export type DivergedNoteIndex = NoteIndexState & {
  readonly status: "diverged";
  readonly divergence: NoteDivergence;
};

export type NoteIndex = SyncedNoteIndex | DivergedNoteIndex;

const bare = (value: Hex): string => value.slice(2).toLowerCase();

const prefixed = (value: string): Hex => `0x${value}`;

const rootOf = (tree: NoteTree): Hex =>
  noteTreeRoot(tree).match({
    ok: prefixed,
    err: (error) => panic("The note tree root needs the loaded crypto library.", error),
  });

export const emptyNoteIndex = (): Result<NoteIndex, CryptoNotLoadedError> =>
  noteTreeRoot(EMPTY_NOTE_TREE).map((root) => ({
    status: "synced",
    tree: EMPTY_NOTE_TREE,
    root: prefixed(root),
    notes: [],
  }));

export const noteCount = (index: NoteIndex): number => index.notes.length;

const diverge = (
  index: SyncedNoteIndex,
  log: NotesCommittedLog,
  reason: NoteDivergenceReason,
  message: string,
): DivergedNoteIndex => ({
  ...index,
  status: "diverged",
  divergence: {
    reason,
    firstLeafIndex: log.firstLeafIndex,
    blockNumber: log.blockNumber,
    transactionHash: log.transactionHash,
    message: `${message} The indexer stops adding notes at block ${log.blockNumber}.`,
  },
});

const recordsOf = (log: NotesCommittedLog, first: number): ReadonlyArray<NoteRecord> =>
  log.commitments.map((commitment, at) => ({
    leafIndex: first + at,
    commitment: prefixed(bare(commitment)),
    memo: log.memos[at] ?? "0x",
    blockNumber: log.blockNumber,
    transactionHash: log.transactionHash,
  }));

const withTree = (index: SyncedNoteIndex, log: NotesCommittedLog, tree: NoteTree): NoteIndex => {
  const root = rootOf(tree);
  return root === prefixed(bare(log.newRoot))
    ? {
        status: "synced",
        tree,
        root,
        notes: [...index.notes, ...recordsOf(log, index.notes.length)],
      }
    : diverge(
        index,
        log,
        "root",
        `The note tree root after leaf ${tree.size - 1} is ${root}, but the Pool gave ${log.newRoot}.`,
      );
};

const isKnownLog = (index: SyncedNoteIndex, log: NotesCommittedLog): boolean => {
  const first = Number(log.firstLeafIndex);
  return (
    log.commitments.length > 0 &&
    log.commitments.length === log.memos.length &&
    log.commitments.every(
      (commitment, at) =>
        index.notes[first + at]?.commitment === prefixed(bare(commitment)) &&
        index.notes[first + at]?.memo.toLowerCase() === log.memos[at]?.toLowerCase(),
    )
  );
};

const relocate = (index: SyncedNoteIndex, log: NotesCommittedLog): SyncedNoteIndex => {
  const first = Number(log.firstLeafIndex);
  const last = first + log.commitments.length;
  return {
    ...index,
    notes: index.notes.map((note) =>
      note.leafIndex >= first && note.leafIndex < last
        ? { ...note, blockNumber: log.blockNumber, transactionHash: log.transactionHash }
        : note,
    ),
  };
};

const addEarlierLog = (index: SyncedNoteIndex, log: NotesCommittedLog): NoteIndex =>
  isKnownLog(index, log)
    ? relocate(index, log)
    : diverge(
        index,
        log,
        "conflict",
        `The Pool committed other notes from leaf ${log.firstLeafIndex} than the indexer has.`,
      );

const addLog = (index: SyncedNoteIndex, log: NotesCommittedLog): NoteIndex => {
  if (log.firstLeafIndex < BigInt(index.notes.length)) {
    return addEarlierLog(index, log);
  }
  if (log.firstLeafIndex > BigInt(index.notes.length)) {
    return diverge(
      index,
      log,
      "gap",
      `The next leaf index is ${index.notes.length}, but the Pool committed notes from leaf ${log.firstLeafIndex}.`,
    );
  }
  if (log.commitments.length === 0 || log.commitments.length !== log.memos.length) {
    return diverge(
      index,
      log,
      "shape",
      `The Pool committed ${log.commitments.length} commitments with ${log.memos.length} memos.`,
    );
  }
  return appendLeaves(index.tree, log.commitments.map(bare)).match({
    ok: (tree) => withTree(index, log, tree),
    err: (error) =>
      error.match({
        InvalidDigestError: () =>
          diverge(index, log, "commitment", "A committed note commitment is not a digest."),
        NoteTreeFullError: (full) => diverge(index, log, "full", full.message),
        CryptoNotLoadedError: (notLoaded) =>
          panic("The note tree needs the loaded crypto library.", notLoaded),
      }),
  });
};

export const addNoteLogs = (index: NoteIndex, logs: ReadonlyArray<NotesCommittedLog>): NoteIndex =>
  logs.reduce<NoteIndex>(
    (current, log) => (current.status === "synced" ? addLog(current, log) : current),
    index,
  );
