import { hiddenOwner } from "@orbinum/crypto";
import { Result, TaggedError } from "better-result";
import { CryptoNotLoadedError } from "../bag/open-bag.ts";
import { checkDigest } from "../field/digest.ts";
import type { InvalidDigestError } from "../field/digest.ts";

export const NOTE_TREE_DEPTH = 20;

export const NOTE_TREE_CAPACITY = 2 ** NOTE_TREE_DEPTH;

export const EMPTY_LEAF = "00".repeat(48);

export type MerklePathStep = {
  readonly sibling: string;
  readonly right: boolean;
};

export type MerklePath = ReadonlyArray<MerklePathStep>;

export type NoteTree = {
  readonly size: number;
  readonly levels: ReadonlyArray<ReadonlyArray<string>>;
};

export const EMPTY_NOTE_TREE: NoteTree = {
  size: 0,
  levels: Array.from({ length: NOTE_TREE_DEPTH + 1 }, (): ReadonlyArray<string> => []),
};

export class LeafIndexError extends TaggedError("LeafIndexError")<{
  index: number;
  size: number;
  message: string;
}> {}

export class NoteTreeFullError extends TaggedError("NoteTreeFullError")<{
  size: number;
  added: number;
  message: string;
}> {}

export type AppendLeavesError = InvalidDigestError | NoteTreeFullError | CryptoNotLoadedError;

export type NoteTreePathError = LeafIndexError | CryptoNotLoadedError;

const notLoaded = (cause: unknown): CryptoNotLoadedError =>
  new CryptoNotLoadedError({
    message:
      "The @orbinum/crypto WASM module is not loaded, so the note tree cannot be hashed. Load the module first, then try again.",
    cause,
  });

export const withLibrary = <T>(compute: () => Awaited<T>): Result<T, CryptoNotLoadedError> =>
  Result.try<T, CryptoNotLoadedError>({ try: compute, catch: notLoaded });

export const compress = (left: string, right: string): string => hiddenOwner(left, right);

export const computeEmptySubtrees = (): ReadonlyArray<string> =>
  Array.from({ length: NOTE_TREE_DEPTH }).reduce<ReadonlyArray<string>>(
    (subtrees) => {
      const top = subtrees.at(-1) ?? EMPTY_LEAF;
      return [...subtrees, compress(top, top)];
    },
    [EMPTY_LEAF],
  );

export const emptySubtrees = (): Result<ReadonlyArray<string>, CryptoNotLoadedError> =>
  withLibrary(computeEmptySubtrees);

const nodeAt = (
  level: ReadonlyArray<string> | undefined,
  index: number,
  empty: ReadonlyArray<string>,
  height: number,
): string => level?.[index] ?? empty[height] ?? EMPTY_LEAF;

const parentLevel = (
  tree: NoteTree,
  children: ReadonlyArray<string>,
  height: number,
  size: number,
  empty: ReadonlyArray<string>,
): ReadonlyArray<string> => {
  const first = Math.floor(tree.size / 2 ** height);
  const count = Math.ceil(size / 2 ** height);
  const kept = (tree.levels[height] ?? []).slice(0, first);
  const added = Array.from({ length: count - first }, (_, at) => {
    const index = first + at;
    return compress(
      nodeAt(children, 2 * index, empty, height - 1),
      nodeAt(children, 2 * index + 1, empty, height - 1),
    );
  });
  return [...kept, ...added];
};

const rebuild = (tree: NoteTree, leaves: ReadonlyArray<string>): NoteTree => {
  const empty = computeEmptySubtrees();
  const size = tree.size + leaves.length;
  const levels: Array<ReadonlyArray<string>> = [[...(tree.levels[0] ?? []), ...leaves]];
  for (let height = 1; height <= NOTE_TREE_DEPTH; height += 1) {
    levels.push(parentLevel(tree, levels[height - 1] ?? [], height, size, empty));
  }
  return { size, levels };
};

export const checkLeaves = (
  leaves: ReadonlyArray<string>,
): Result<ReadonlyArray<string>, InvalidDigestError> =>
  Result.all(leaves.map((leaf, index) => checkDigest(`leaves[${index}]`, leaf)));

export const checkRoom = (
  tree: Pick<NoteTree, "size">,
  added: number,
): Result<number, NoteTreeFullError> =>
  tree.size + added <= NOTE_TREE_CAPACITY
    ? Result.ok(added)
    : Result.err(
        new NoteTreeFullError({
          size: tree.size,
          added,
          message: `The note tree has ${tree.size} of ${NOTE_TREE_CAPACITY} leaves, so ${added} more leaves do not fit.`,
        }),
      );

export const appendLeaves = (
  tree: NoteTree,
  leaves: ReadonlyArray<string>,
): Result<NoteTree, AppendLeavesError> =>
  checkRoom(tree, leaves.length)
    .andThen(() => checkLeaves(leaves))
    .andThen((checked) =>
      checked.length === 0 ? Result.ok(tree) : withLibrary(() => rebuild(tree, checked)),
    );

export const noteTree = (leaves: ReadonlyArray<string>): Result<NoteTree, AppendLeavesError> =>
  appendLeaves(EMPTY_NOTE_TREE, leaves);

export const noteTreeRoot = (tree: NoteTree): Result<string, CryptoNotLoadedError> =>
  tree.size === 0
    ? emptySubtrees().map((empty) => empty[NOTE_TREE_DEPTH] ?? EMPTY_LEAF)
    : Result.ok(tree.levels[NOTE_TREE_DEPTH]?.[0] ?? EMPTY_LEAF);

const checkIndex = (tree: NoteTree, index: number): Result<number, LeafIndexError> =>
  Number.isInteger(index) && index >= 0 && index < tree.size
    ? Result.ok(index)
    : Result.err(
        new LeafIndexError({
          index,
          size: tree.size,
          message: `The note tree has ${tree.size} leaves, so it has no leaf with index ${index}.`,
        }),
      );

const pathOf = (tree: NoteTree, index: number, empty: ReadonlyArray<string>): MerklePath =>
  Array.from({ length: NOTE_TREE_DEPTH }, (_, height) => {
    const position = Math.floor(index / 2 ** height);
    return {
      sibling: nodeAt(tree.levels[height], position ^ 1, empty, height),
      right: position % 2 === 1,
    };
  });

export const noteTreePath = (
  tree: NoteTree,
  index: number,
): Result<MerklePath, NoteTreePathError> =>
  checkIndex(tree, index).andThen((checked) =>
    emptySubtrees().map((empty) => pathOf(tree, checked, empty)),
  );
