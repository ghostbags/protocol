import type { Result } from "better-result";
import { panic } from "better-result";
import { DIGEST_BYTES } from "../field/digest.ts";
import { emptySubtrees, NOTE_TREE_DEPTH } from "../tree/note-tree.ts";
import { isHex, parseVectorFile, VECTOR_FILE_FORMAT, VECTOR_FILE_VERSION } from "./file.ts";
import type { Hex, VectorFile, VectorFileError } from "./file.ts";

export const EMPTY_SUBTREES_SUITE = "empty-subtrees";

export type EmptySubtreeVector = {
  readonly name: string;
  readonly height: number;
  readonly root: Hex;
};

export const isDigestHex = (value: unknown): value is Hex =>
  isHex(value) && value.length === 2 + DIGEST_BYTES * 2;

export const isEmptySubtreeVector = (item: unknown): item is EmptySubtreeVector =>
  typeof item === "object" &&
  item !== null &&
  "name" in item &&
  typeof item.name === "string" &&
  "height" in item &&
  typeof item.height === "number" &&
  Number.isInteger(item.height) &&
  item.height >= 0 &&
  item.height <= NOTE_TREE_DEPTH &&
  "root" in item &&
  isDigestHex(item.root);

const vectorName = (height: number): string =>
  height === 0
    ? "e_0, the empty leaf"
    : height === NOTE_TREE_DEPTH
      ? `e_${height}, the root of the empty note tree and the first Pool root`
      : `e_${height}, the root of an empty subtree of height ${height}`;

export const emptySubtreeVectorFile = (): VectorFile<EmptySubtreeVector> => ({
  format: VECTOR_FILE_FORMAT,
  version: VECTOR_FILE_VERSION,
  suite: EMPTY_SUBTREES_SUITE,
  description:
    "The roots e_0 to e_20 of the empty subtrees of the depth-20 note tree. e_0 is the zero digest (48 zero bytes). e_(k+1) = C(e_k, e_k), where C is the @orbinum/crypto 0.3.1 compression (hiddenOwner(left, right)). e_20 is the root of the empty tree.",
  vectors: emptySubtrees().match({
    ok: (roots) =>
      roots.map((root, height) => ({ name: vectorName(height), height, root: `0x${root}` })),
    err: (error) => panic("The empty subtrees need the @orbinum/crypto WASM module.", error),
  }),
});

export const parseEmptySubtreeVectors = (
  json: string,
): Result<ReadonlyArray<EmptySubtreeVector>, VectorFileError> =>
  parseVectorFile(json, EMPTY_SUBTREES_SUITE, isEmptySubtreeVector).map((file) => file.vectors);
