import { panic } from "better-result";
import type { BagNote } from "./bag-state.ts";

export type MergeAction = "send" | "unshield";

export type PlanMergesParameters = {
  readonly amount: bigint;
  readonly fee: bigint;
  readonly action: MergeAction;
};

export type MergeInput =
  | { readonly source: "note"; readonly note: BagNote }
  | { readonly source: "merge"; readonly merge: number };

export type Merge = {
  readonly inputs: readonly [MergeInput, MergeInput];
  readonly value: bigint;
  readonly fee: bigint;
};

export type MergePlan =
  | {
      readonly status: "planned";
      readonly merges: ReadonlyArray<Merge>;
      readonly inputs: ReadonlyArray<MergeInput>;
      readonly value: bigint;
    }
  | { readonly status: "insufficient"; readonly required: bigint; readonly available: bigint };

const INPUTS: Readonly<Record<MergeAction, number>> = { send: 2, unshield: 1 };

const sumOf = (notes: ReadonlyArray<BagNote>): bigint =>
  notes.reduce((total, note) => total + note.value, 0n);

const compareBigint = (a: bigint, b: bigint): number => {
  if (a === b) {
    return 0;
  }
  return a < b ? -1 : 1;
};

const largestFirst = (a: BagNote, b: BagNote): number =>
  compareBigint(b.value, a.value) || a.leafIndex - b.leafIndex;

const fromNote = (note: BagNote): MergeInput => ({ source: "note", note });

const smallestFirst = (a: BagNote, b: BagNote): number => largestFirst(b, a);

const bySum = (a: ReadonlyArray<BagNote>, b: ReadonlyArray<BagNote>): number =>
  compareBigint(sumOf(a), sumOf(b));

const smallestPair = (
  notes: ReadonlyArray<BagNote>,
  required: bigint,
): ReadonlyArray<BagNote> | undefined =>
  notes
    .flatMap((first, at) => notes.slice(at + 1).map((second) => [first, second]))
    .filter((pair) => sumOf(pair) >= required)
    .toSorted(bySum)
    .at(0);

const direct = (
  notes: ReadonlyArray<BagNote>,
  parameters: PlanMergesParameters,
  required: bigint,
): ReadonlyArray<BagNote> | undefined => {
  const sorted = notes.toSorted(smallestFirst);
  const single = sorted.find((note) => note.value >= required);
  if (single !== undefined) {
    return [single];
  }
  return parameters.action === "send" ? smallestPair(sorted, required) : undefined;
};

const noteInput = (notes: ReadonlyArray<BagNote>, index: number): MergeInput => {
  const note = notes[index];
  return note === undefined ? panic("A merge joins 2 notes.") : fromNote(note);
};

const mergeChain = (notes: ReadonlyArray<BagNote>, fee: bigint): ReadonlyArray<Merge> =>
  notes.slice(1).map((_, at) => ({
    inputs: [
      at === 0 ? noteInput(notes, 0) : { source: "merge", merge: at - 1 },
      noteInput(notes, at + 1),
    ],
    value: sumOf(notes.slice(0, at + 2)) - BigInt(at + 1) * fee,
    fee,
  }));

const withMerges = (
  notes: ReadonlyArray<BagNote>,
  parameters: PlanMergesParameters,
  mergeCount: number,
): MergePlan => {
  const inputs = INPUTS[parameters.action];
  const merged = notes.slice(0, mergeCount + 1);
  const rest = notes.slice(mergeCount + 1, mergeCount + inputs);
  const merges = mergeChain(merged, parameters.fee);
  return {
    status: "planned",
    merges,
    inputs: [{ source: "merge", merge: merges.length - 1 }, ...rest.map(fromNote)],
    value: sumOf([...merged, ...rest]) - BigInt(mergeCount) * parameters.fee,
  };
};

export const planMerges = (
  notes: ReadonlyArray<BagNote>,
  parameters: PlanMergesParameters,
): MergePlan => {
  const required = parameters.amount + parameters.fee;
  const spendable = notes.filter((note) => !note.spent && note.value > 0n);
  const chosen = direct(spendable, parameters, required);
  if (chosen !== undefined) {
    return { status: "planned", merges: [], inputs: chosen.map(fromNote), value: sumOf(chosen) };
  }
  const useful = spendable.filter((note) => note.value > parameters.fee).toSorted(largestFirst);
  const inputs = INPUTS[parameters.action];
  const mergeCount = Array.from(
    { length: Math.max(0, useful.length - inputs) },
    (_, at) => at + 1,
  ).find(
    (count) => sumOf(useful.slice(0, count + inputs)) - BigInt(count) * parameters.fee >= required,
  );
  if (mergeCount !== undefined) {
    return withMerges(useful, parameters, mergeCount);
  }
  const allMerges = BigInt(Math.max(0, useful.length - inputs));
  return {
    status: "insufficient",
    required: required + allMerges * parameters.fee,
    available: sumOf(useful),
  };
};
