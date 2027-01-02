import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { initSync, merkleRoot, noteCommitment } from "@orbinum/crypto";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import {
  appendLeaves,
  EMPTY_LEAF,
  EMPTY_NOTE_TREE,
  emptySubtrees,
  NOTE_TREE_DEPTH,
  noteTree,
  noteTreePath,
  noteTreeRoot,
} from "../src/index.ts";
import type { MerklePath, NoteTree } from "../src/index.ts";

const ZERO_DIGEST = "00".repeat(48);
const E_1 =
  "5640481b4795cb3cafc8ef05eef5915f7a88c85370484a0657e6c03494f235480d995b2469cd821d98f14707f4c39b5b";
const OWNER = "01".repeat(48);

const leafAt = (index: number): string =>
  noteCommitment(String(index + 1), 1, OWNER, (index + 2).toString(16).padStart(2, "0").repeat(48));

const leaves = (count: number): ReadonlyArray<string> =>
  Array.from({ length: count }, (_, at) => leafAt(at));

const libraryRoot = (leaf: string, path: MerklePath): string =>
  merkleRoot(leaf, JSON.stringify(path));

const build = (count: number): NoteTree => noteTree(leaves(count)).unwrap();

beforeAll(() => {
  const require = createRequire(import.meta.url);
  initSync({ module: readFileSync(require.resolve("@orbinum/crypto/orbinum_crypto_bg.wasm")) });
});

describe("emptySubtrees", () => {
  it("starts at the zero digest and has one root for each height from 0 to 20", () => {
    const empty = emptySubtrees().unwrap();

    expect(EMPTY_LEAF).toBe(ZERO_DIGEST);
    expect(NOTE_TREE_DEPTH).toBe(20);
    expect(empty).toHaveLength(21);
    expect(empty[0]).toBe(ZERO_DIGEST);
    expect(empty[1]).toBe(E_1);
  });

  it("ends at the library root of an empty leaf whose siblings are all empty", () => {
    const empty = emptySubtrees().unwrap();
    const path = empty.slice(0, 20).map((sibling) => ({ sibling, right: false }));

    expect(libraryRoot(ZERO_DIGEST, path)).toBe(empty[20]);
  });
});

describe("noteTreeRoot", () => {
  it("is the empty root e_20 for a tree with no leaves", () => {
    expect(noteTreeRoot(EMPTY_NOTE_TREE).unwrap()).toBe(emptySubtrees().unwrap()[20]);
  });

  it("changes when a leaf is added", () => {
    expect(noteTreeRoot(build(3)).unwrap()).not.toBe(noteTreeRoot(build(2)).unwrap());
  });
});

describe("noteTreePath", () => {
  it.each([1, 2, 3, 5, 8])(
    "gives paths that the library folds to the tree root in a tree of %i leaves",
    (count) => {
      const tree = build(count);
      const root = noteTreeRoot(tree).unwrap();

      leaves(count).forEach((leaf, index) => {
        const path = noteTreePath(tree, index).unwrap();
        expect(path).toHaveLength(20);
        expect(libraryRoot(leaf, path)).toBe(root);
      });
    },
  );

  it("marks a leaf with an odd index as the right child", () => {
    const path = noteTreePath(build(2), 1).unwrap();

    expect(path[0]).toEqual({ sibling: leafAt(0), right: true });
  });

  it("gives a LeafIndexError for an index that has no leaf", () => {
    const result = noteTreePath(build(3), 3);

    expect(result.isErr() && result.error).toMatchObject({
      _tag: "LeafIndexError",
      index: 3,
      size: 3,
    });
  });
});

describe("appendLeaves", () => {
  it("gives the same tree as one build with all the leaves", () => {
    const stepwise = appendLeaves(appendLeaves(build(3), leaves(7).slice(3)).unwrap(), []).unwrap();

    expect(stepwise).toEqual(build(7));
  });

  it("keeps the tree that it gets", () => {
    const tree = build(2);
    const before = structuredClone(tree);

    appendLeaves(tree, [leafAt(2)]).unwrap();

    expect(tree).toEqual(before);
  });

  it("gives an InvalidDigestError for a leaf that is not a canonical digest", () => {
    const result = appendLeaves(build(1), [leafAt(1), "ff".repeat(48)]);

    expect(result.isErr() && result.error).toMatchObject({
      _tag: "InvalidDigestError",
      field: "leaves[1]",
    });
  });

  it("gives a NoteTreeFullError when the leaves do not fit in 2^20 places", () => {
    const full: NoteTree = { size: 2 ** 20, levels: EMPTY_NOTE_TREE.levels };

    const result = appendLeaves(full, [leafAt(0)]);

    expect(result.isErr() && result.error).toMatchObject({
      _tag: "NoteTreeFullError",
      size: 2 ** 20,
      added: 1,
    });
  });
});
