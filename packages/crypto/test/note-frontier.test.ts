import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { initSync, noteCommitment } from "@orbinum/crypto";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import {
  appendToFrontier,
  EMPTY_NOTE_FRONTIER,
  frontierRoot,
  NOTE_TREE_CAPACITY,
  noteTree,
  noteTreeRoot,
  parseNoteTreeVectors,
} from "../src/index.ts";
import type { NoteFrontier, NoteTreeVector } from "../src/index.ts";

const OWNER = "01".repeat(48);

const leafAt = (index: number): string =>
  noteCommitment(String(index + 1), 1, OWNER, (index + 2).toString(16).padStart(2, "0").repeat(48));

const leaves = (count: number): ReadonlyArray<string> =>
  Array.from({ length: count }, (_, at) => leafAt(at));

const readTrees = (): ReadonlyArray<NoteTreeVector> =>
  parseNoteTreeVectors(
    readFileSync(new URL("../../../vectors/note-trees.json", import.meta.url), "utf8"),
  ).match({
    ok: (vectors) => vectors,
    err: (error) => expect.fail(error.message),
  });

const bare = (hex: string): string => hex.slice(2);

const rootOf = (frontier: NoteFrontier): string => frontierRoot(frontier).unwrap();

beforeAll(() => {
  const require = createRequire(import.meta.url);
  initSync({ module: readFileSync(require.resolve("@orbinum/crypto/orbinum_crypto_bg.wasm")) });
});

describe("note frontier", () => {
  it("has the root of each note tree vector", () => {
    readTrees().forEach((vector) => {
      const frontier = appendToFrontier(EMPTY_NOTE_FRONTIER, vector.leaves.map(bare)).unwrap();

      expect(frontier.size).toBe(vector.leaves.length);
      expect(`0x${rootOf(frontier)}`).toBe(vector.root);
    });
  });

  it("has the root of the full note tree after leaves added in several steps", () => {
    const all = leaves(37);
    const frontier = [all.slice(0, 1), all.slice(1, 8), all.slice(8, 9), all.slice(9)].reduce(
      (current, step) => appendToFrontier(current, step).unwrap(),
      EMPTY_NOTE_FRONTIER,
    );

    expect(frontier.size).toBe(37);
    expect(rootOf(frontier)).toBe(noteTreeRoot(noteTree(all).unwrap()).unwrap());
  });

  it("keeps the frontier it starts from", () => {
    const start = appendToFrontier(EMPTY_NOTE_FRONTIER, leaves(3)).unwrap();
    const copy = structuredClone(start);

    appendToFrontier(start, leaves(5).slice(3)).unwrap();

    expect(start).toStrictEqual(copy);
  });

  it("refuses a leaf that is not a digest", () => {
    const result = appendToFrontier(EMPTY_NOTE_FRONTIER, [leafAt(0), "ff".repeat(48)]);

    expect(result.isErr() && result.error).toMatchObject({
      _tag: "InvalidDigestError",
      field: "leaves[1]",
    });
  });

  it("refuses leaves that do not fit in the tree", () => {
    const full: NoteFrontier = { ...EMPTY_NOTE_FRONTIER, size: NOTE_TREE_CAPACITY };

    const result = appendToFrontier(full, [leafAt(0)]);

    expect(result.isErr() && result.error).toMatchObject({
      _tag: "NoteTreeFullError",
      size: NOTE_TREE_CAPACITY,
      added: 1,
    });
  });
});
