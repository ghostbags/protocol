import type { BagNote } from "../bag/bag-state.ts";

export const MAX_SEND_INPUTS = 2;

export type NoteSelection =
  | { readonly status: "selected"; readonly notes: ReadonlyArray<BagNote> }
  | { readonly status: "insufficient"; readonly available: bigint }
  | { readonly status: "merge-needed"; readonly available: bigint; readonly largestSend: bigint };

const sumOf = (notes: ReadonlyArray<BagNote>): bigint =>
  notes.reduce((total, note) => total + note.value, 0n);

const byValue = (a: BagNote, b: BagNote): number =>
  a.value === b.value ? a.leafIndex - b.leafIndex : a.value < b.value ? -1 : 1;

const smallestPair = (
  notes: ReadonlyArray<BagNote>,
  required: bigint,
): ReadonlyArray<BagNote> | undefined =>
  notes
    .flatMap((first, at) => notes.slice(at + 1).map((second) => [first, second] as const))
    .filter((pair) => sumOf(pair) >= required)
    .toSorted((a, b) => (sumOf(a) === sumOf(b) ? 0 : sumOf(a) < sumOf(b) ? -1 : 1))
    .at(0);

export const selectNotes = (
  notes: ReadonlyArray<BagNote>,
  amount: bigint,
  fee: bigint,
): NoteSelection => {
  const required = amount + fee;
  const spendable = notes.filter((note) => !note.spent && note.value > 0n).toSorted(byValue);
  const single = spendable.find((note) => note.value >= required);
  if (single !== undefined) {
    return { status: "selected", notes: [single] };
  }
  const pair = smallestPair(spendable, required);
  if (pair !== undefined) {
    return { status: "selected", notes: pair };
  }
  const available = sumOf(spendable);
  if (available < required) {
    return { status: "insufficient", available };
  }
  const largest = sumOf(spendable.slice(-MAX_SEND_INPUTS));
  return {
    status: "merge-needed",
    available,
    largestSend: largest > fee ? largest - fee : 0n,
  };
};
