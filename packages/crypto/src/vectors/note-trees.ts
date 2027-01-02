import { noteCommitment } from "@orbinum/crypto";
import { panic, Result } from "better-result";
import { noteTree, noteTreePath, noteTreeRoot } from "../tree/note-tree.ts";
import type { MerklePath, NoteTree } from "../tree/note-tree.ts";
import { isDigestHex } from "./empty-subtrees.ts";
import { parseVectorFile, VECTOR_FILE_FORMAT, VECTOR_FILE_VERSION } from "./file.ts";
import type { Hex, VectorFile, VectorFileError } from "./file.ts";

export const NOTE_TREES_SUITE = "note-trees";

export type NoteTreePathStepVector = {
  readonly sibling: Hex;
  readonly right: boolean;
};

export type NoteTreePathVector = {
  readonly index: number;
  readonly steps: ReadonlyArray<NoteTreePathStepVector>;
};

export type NoteTreeVector = {
  readonly name: string;
  readonly leaves: ReadonlyArray<Hex>;
  readonly root: Hex;
  readonly paths: ReadonlyArray<NoteTreePathVector>;
};

export type NoteTreeCase = {
  readonly name: string;
  readonly leafCount: number;
};

const isStep = (item: unknown): item is NoteTreePathStepVector =>
  typeof item === "object" &&
  item !== null &&
  "sibling" in item &&
  isDigestHex(item.sibling) &&
  "right" in item &&
  typeof item.right === "boolean";

const isPath = (item: unknown): item is NoteTreePathVector =>
  typeof item === "object" &&
  item !== null &&
  "index" in item &&
  typeof item.index === "number" &&
  "steps" in item &&
  Array.isArray(item.steps) &&
  item.steps.length === 20 &&
  item.steps.every(isStep);

export const isNoteTreeVector = (item: unknown): item is NoteTreeVector =>
  typeof item === "object" &&
  item !== null &&
  "name" in item &&
  typeof item.name === "string" &&
  "leaves" in item &&
  Array.isArray(item.leaves) &&
  item.leaves.every(isDigestHex) &&
  "root" in item &&
  isDigestHex(item.root) &&
  "paths" in item &&
  Array.isArray(item.paths) &&
  item.paths.length === item.leaves.length &&
  item.paths.every(isPath);

const TEST_OWNER = "01".repeat(48);

const leafAt = (index: number): string =>
  noteCommitment(
    String(index + 1),
    1,
    TEST_OWNER,
    (index + 2).toString(16).padStart(2, "0").repeat(48),
  );

const toHex = (digest: string): Hex => `0x${digest}`;

const pathVector = (index: number, path: MerklePath): NoteTreePathVector => ({
  index,
  steps: path.map((step) => ({ sibling: toHex(step.sibling), right: step.right })),
});

const treeVector = (testCase: NoteTreeCase, leaves: ReadonlyArray<string>, tree: NoteTree) =>
  Result.gen(function* () {
    const root = yield* noteTreeRoot(tree);
    const paths = yield* Result.all(
      leaves.map((_, index) => noteTreePath(tree, index).map((path) => pathVector(index, path))),
    );
    return Result.ok({
      name: testCase.name,
      leaves: leaves.map(toHex),
      root: toHex(root),
      paths,
    });
  });

export const noteTreeVector = (testCase: NoteTreeCase): NoteTreeVector => {
  const leaves = Array.from({ length: testCase.leafCount }, (_, index) => leafAt(index));
  return noteTree(leaves)
    .andThen((tree) => treeVector(testCase, leaves, tree))
    .match({
      ok: (vector) => vector,
      err: (error) => panic(`The "${testCase.name}" note tree case is invalid: ${error.message}`),
    });
};

export const NOTE_TREE_CASES: ReadonlyArray<NoteTreeCase> = [
  { name: "the empty tree", leafCount: 0 },
  { name: "one leaf at index 0", leafCount: 1 },
  { name: "two leaves that share a parent", leafCount: 2 },
  { name: "three leaves, so the last parent has an empty right child", leafCount: 3 },
  { name: "five leaves over three levels", leafCount: 5 },
];

export const noteTreeVectorFile = (
  cases: ReadonlyArray<NoteTreeCase>,
): VectorFile<NoteTreeVector> => ({
  format: VECTOR_FILE_FORMAT,
  version: VECTOR_FILE_VERSION,
  suite: NOTE_TREES_SUITE,
  description:
    "Small depth-20 note trees. Leaves fill from index 0, and a place with no leaf holds the empty subtree of the empty-subtrees suite. Each path goes from the leaf to the root, 20 steps. `right` is true when the node on the path is the right child, so its sibling is on the left. The @orbinum/crypto 0.3.1 merkleRoot(leaf, path) of each path is `root`, with the digests written without 0x.",
  vectors: cases.map(noteTreeVector),
});

export const parseNoteTreeVectors = (
  json: string,
): Result<ReadonlyArray<NoteTreeVector>, VectorFileError> =>
  parseVectorFile(json, NOTE_TREES_SUITE, isNoteTreeVector).map((file) => file.vectors);
