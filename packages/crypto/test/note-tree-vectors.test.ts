import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { hiddenOwner, initSync, merkleRoot } from "@orbinum/crypto";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import {
  emptySubtreeVectorFile,
  formatVectorFile,
  NOTE_TREE_CASES,
  noteTreeVectorFile,
  parseEmptySubtreeVectors,
  parseNoteTreeVectors,
} from "../src/index.ts";
import type { EmptySubtreeVector, NoteTreeVector } from "../src/index.ts";

const VECTORS_DIR = new URL("../../../vectors/", import.meta.url);
const EMPTY_FILE = new URL("empty-subtrees.json", VECTORS_DIR);
const TREES_FILE = new URL("note-trees.json", VECTORS_DIR);

const bare = (hex: string): string => hex.slice(2);

const readEmpty = (): ReadonlyArray<EmptySubtreeVector> =>
  parseEmptySubtreeVectors(readFileSync(EMPTY_FILE, "utf8")).match({
    ok: (vectors) => vectors,
    err: (error) => expect.fail(error.message),
  });

const readTrees = (): ReadonlyArray<NoteTreeVector> =>
  parseNoteTreeVectors(readFileSync(TREES_FILE, "utf8")).match({
    ok: (vectors) => vectors,
    err: (error) => expect.fail(error.message),
  });

beforeAll(() => {
  const require = createRequire(import.meta.url);
  initSync({ module: readFileSync(require.resolve("@orbinum/crypto/orbinum_crypto_bg.wasm")) });
});

describe("empty subtree vectors", () => {
  it("is the output of the vector generator", () => {
    expect(readFileSync(EMPTY_FILE, "utf8")).toBe(formatVectorFile(emptySubtreeVectorFile()));
  });

  it("has e_0 to e_20, from the zero digest, each the compression of the one before", () => {
    const vectors = readEmpty();

    expect(vectors.map((vector) => vector.height)).toEqual(
      Array.from({ length: 21 }, (_, height) => height),
    );
    expect(vectors[0]?.root).toBe(`0x${"00".repeat(48)}`);
    vectors.slice(1).forEach((vector, at) => {
      const below = bare(vectors[at]?.root ?? "");
      expect(bare(vector.root)).toBe(hiddenOwner(below, below));
    });
  });
});

describe("note tree vectors", () => {
  const vectors = readTrees();
  const named = vectors.map((vector) => [vector.name, vector] as const);

  it("is the output of the vector generator", () => {
    expect(readFileSync(TREES_FILE, "utf8")).toBe(
      formatVectorFile(noteTreeVectorFile(NOTE_TREE_CASES)),
    );
  });

  it("has the empty root e_20 for the empty tree", () => {
    expect(vectors[0]?.leaves).toEqual([]);
    expect(vectors[0]?.root).toBe(readEmpty()[20]?.root);
  });

  it.each(named)(
    "%s: every path folds to the root with the library merkleRoot",
    (_name, vector) => {
      vector.paths.forEach((path) => {
        const steps = path.steps.map((step) => ({
          sibling: bare(step.sibling),
          right: step.right,
        }));
        expect(merkleRoot(bare(vector.leaves[path.index] ?? ""), JSON.stringify(steps))).toBe(
          bare(vector.root),
        );
      });
    },
  );
});
