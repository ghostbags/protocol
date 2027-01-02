import type { CommittableShield } from "@ghostbags/crypto";
import type { Hex } from "viem";
import type { NoteIndex, NotesCommittedLog } from "../indexer/notes.ts";
import { addNoteLogs } from "../indexer/notes.ts";

export type ShieldQueuedLog = CommittableShield & { readonly kind: "queued" };

export type ShieldStepLog = {
  readonly kind: "approved" | "committed";
  readonly shieldId: bigint;
};

export type PoolNotesLog = {
  readonly kind: "notes";
  readonly notes: NotesCommittedLog;
};

export type PoolLog = ShieldQueuedLog | ShieldStepLog | PoolNotesLog;

export type ShieldState = "waiting" | "approved" | "committed";

export type ShieldEntry = CommittableShield & { readonly state: ShieldState };

export const RECENT_ROOTS = 100;

export type PoolView = {
  readonly shields: Readonly<Record<string, ShieldEntry>>;
  readonly notes: NoteIndex;
  readonly recentRoots: ReadonlyArray<Hex>;
};

export const emptyPoolView = (notes: NoteIndex): PoolView => ({
  shields: {},
  notes,
  recentRoots: [notes.root],
});

const withShield = (view: PoolView, entry: ShieldEntry): PoolView => ({
  ...view,
  shields: { ...view.shields, [entry.shieldId.toString()]: entry },
});

const stepShield = (view: PoolView, shieldId: bigint, state: ShieldState): PoolView => {
  const entry = view.shields[shieldId.toString()];
  return entry === undefined ? view : withShield(view, { ...entry, state });
};

const withNotes = (view: PoolView, notes: NoteIndex): PoolView =>
  notes.status === "synced" && notes.root !== view.notes.root
    ? { ...view, notes, recentRoots: [...view.recentRoots, notes.root].slice(-RECENT_ROOTS) }
    : { ...view, notes };

const addLog = (view: PoolView, log: PoolLog): PoolView => {
  switch (log.kind) {
    case "queued": {
      const { kind: _kind, ...shield } = log;
      return withShield(view, { ...shield, state: "waiting" });
    }
    case "approved":
      return stepShield(view, log.shieldId, "approved");
    case "committed":
      return stepShield(view, log.shieldId, "committed");
    case "notes":
      return withNotes(view, addNoteLogs(view.notes, [log.notes]));
    default: {
      const unreachable: never = log;
      return unreachable;
    }
  }
};

export const addPoolLogs = (view: PoolView, logs: ReadonlyArray<PoolLog>): PoolView =>
  logs.reduce(addLog, view);

export const findShield = (view: PoolView, shieldId: bigint): ShieldEntry | undefined =>
  view.shields[shieldId.toString()];

const compareBigint = (a: bigint, b: bigint): number => {
  if (a < b) {
    return -1;
  }
  return a > b ? 1 : 0;
};

export const shieldsToCommit = (view: PoolView, max: number): ReadonlyArray<bigint> =>
  Object.values(view.shields)
    .filter((entry) => entry.state === "approved")
    .map((entry) => entry.shieldId)
    .toSorted(compareBigint)
    .slice(0, max);
