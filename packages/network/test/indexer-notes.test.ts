import { readFileSync } from "node:fs";
import { NOTE_TREE_DEPTH, parseNoteTreeVectors } from "@ghostbags/crypto";
import type { NoteTreeVector } from "@ghostbags/crypto";
import { merkleRoot } from "@orbinum/crypto";
import type { Hex } from "viem";
import { toEventSelector } from "viem";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import {
  addNoteLogs,
  createIndexerApp,
  EMPTY_BUNDLE_INDEX,
  emptyNoteIndex,
  loadCryptoLibrary,
  NOTES_COMMITTED_EVENT,
  NOTES_PAGE_SIZE,
} from "../src/index.ts";
import type { NoteIndex, NotesCommittedLog, WireNotePath, WireNotesPage } from "../src/index.ts";

const vectors = parseNoteTreeVectors(
  readFileSync(new URL("../../../vectors/note-trees.json", import.meta.url), "utf8"),
).match({
  ok: (parsed) => parsed,
  err: (error) => expect.fail(error.message),
});

const treeWith = (size: number): NoteTreeVector =>
  vectors.find((vector) => vector.leaves.length === size) ??
  expect.fail(`no note tree vector with ${size} leaves`);

const FIVE = treeWith(5);

const leaf = (index: number): Hex => FIVE.leaves[index] ?? expect.fail(`no leaf ${index}`);

const memoOf = (index: number): Hex => `0x11${index.toString(16).padStart(2, "0").repeat(100)}`;

const TX_HASH: Hex = `0x${"cd".repeat(32)}`;

const commitLog = (
  first: number,
  count: number,
  newRoot: Hex,
  blockNumber = BigInt(10 + first),
): NotesCommittedLog => ({
  firstLeafIndex: BigInt(first),
  commitments: Array.from({ length: count }, (_, at) => leaf(first + at)),
  memos: Array.from({ length: count }, (_, at) => memoOf(first + at)),
  newRoot,
  blockNumber,
  transactionHash: TX_HASH,
});

const FIVE_LOGS: ReadonlyArray<NotesCommittedLog> = [
  commitLog(0, 1, treeWith(1).root),
  commitLog(1, 1, treeWith(2).root),
  commitLog(2, 1, treeWith(3).root),
  commitLog(3, 2, FIVE.root),
];

let empty: NoteIndex | undefined;

beforeAll(async () => {
  (await loadCryptoLibrary()).match({
    ok: () => undefined,
    err: (error) => expect.fail(error.message),
  });
  empty = emptyNoteIndex().match({
    ok: (index) => index,
    err: (error) => expect.fail(error.message),
  });
});

const emptyIndex = (): NoteIndex => empty ?? expect.fail("The note index was not created.");

const appWith = (notes: NoteIndex | undefined, poolBlock?: bigint) =>
  createIndexerApp({
    bundles: () => EMPTY_BUNDLE_INDEX,
    directoryBlock: () => undefined,
    notes: () => notes,
    poolBlock: () => poolBlock,
  });

const getJson = async (
  notes: NoteIndex | undefined,
  path: string,
): Promise<{ status: number; body: unknown }> => {
  const response = await appWith(notes).request(path);
  return { status: response.status, body: await response.json() };
};

describe("GET /notes", () => {
  it("serves every committed note with its memo, leaf index and the current root", async () => {
    const notes = addNoteLogs(emptyIndex(), FIVE_LOGS);

    const { status, body } = await getJson(notes, "/notes?from=0");

    expect(status).toBe(200);
    expect(body).toStrictEqual({
      from: 0,
      noteCount: 5,
      root: FIVE.root,
      next: null,
      notes: FIVE.leaves.map((commitment, leafIndex) => ({
        leafIndex,
        commitment,
        memo: memoOf(leafIndex),
        blockNumber: String(10 + (leafIndex === 4 ? 3 : leafIndex)),
        transactionHash: TX_HASH,
      })),
    });
  });
});

const isNotesPage = (value: unknown): value is WireNotesPage =>
  typeof value === "object" && value !== null && "notes" in value && Array.isArray(value.notes);

const isNotePath = (value: unknown): value is WireNotePath =>
  typeof value === "object" && value !== null && "path" in value && Array.isArray(value.path);

const pageAt = async (notes: NoteIndex, path: string): Promise<WireNotesPage> => {
  const { status, body } = await getJson(notes, path);
  expect(status).toBe(200);
  return isNotesPage(body) ? body : expect.fail(`not a notes page: ${JSON.stringify(body)}`);
};

const pathOf = async (notes: NoteIndex, leafIndex: number): Promise<WireNotePath> => {
  const { status, body } = await getJson(notes, `/path/${leafIndex}`);
  expect(status).toBe(200);
  return isNotePath(body) ? body : expect.fail(`not a note path: ${JSON.stringify(body)}`);
};

const bare = (value: Hex): string => value.slice(2);

const libraryRoot = (path: WireNotePath): Hex =>
  `0x${merkleRoot(
    bare(path.commitment),
    JSON.stringify(path.path.map((step) => ({ sibling: bare(step.sibling), right: step.right }))),
  )}`;

const manyNotes = (count: number): NoteIndex => {
  const index = emptyIndex();
  const commitments = Array.from({ length: count }, () => leaf(0));
  return {
    ...index,
    notes: commitments.map((commitment, leafIndex) => ({
      leafIndex,
      commitment,
      memo: memoOf(0),
      blockNumber: 1n,
      transactionHash: TX_HASH,
    })),
  };
};

describe("GET /notes paging", () => {
  it("serves the notes from a leaf index", async () => {
    const page = await pageAt(addNoteLogs(emptyIndex(), FIVE_LOGS), "/notes?from=3");

    expect(page.from).toBe(3);
    expect(page.notes.map((note) => note.commitment)).toStrictEqual([leaf(3), leaf(4)]);
    expect(page.next).toBeNull();
  });

  it("starts at leaf 0 when from is not given", async () => {
    const page = await pageAt(addNoteLogs(emptyIndex(), FIVE_LOGS), "/notes");

    expect(page.from).toBe(0);
    expect(page.notes).toHaveLength(5);
  });

  it("serves an empty page from the end of the tree", async () => {
    const page = await pageAt(addNoteLogs(emptyIndex(), FIVE_LOGS), "/notes?from=9");

    expect(page).toStrictEqual({ from: 9, noteCount: 5, root: FIVE.root, next: null, notes: [] });
  });

  it("serves at most one page and gives the next leaf index", async () => {
    const notes = manyNotes(NOTES_PAGE_SIZE + 2);

    const first = await pageAt(notes, "/notes?from=1");
    const second = await pageAt(notes, `/notes?from=${first.next ?? -1}`);

    expect(NOTES_PAGE_SIZE).toBe(1000);
    expect(first.notes).toHaveLength(1000);
    expect(first.next).toBe(1001);
    expect(second.notes.map((note) => note.leafIndex)).toStrictEqual([1001]);
    expect(second.next).toBeNull();
  });

  it.each(["-1", "1.5", "01", "x", "", "1048576"])(
    "rejects from=%s with status 400",
    async (from) => {
      const { status, body } = await getJson(
        addNoteLogs(emptyIndex(), FIVE_LOGS),
        `/notes?from=${from}`,
      );

      expect(status).toBe(400);
      expect(body).toMatchObject({ error: "InvalidLeafIndex" });
    },
  );
});

describe("GET /path/{leaf}", () => {
  it.each([0, 1, 2, 3, 4])(
    "serves the path of leaf %i, and the library folds it to the current root",
    async (leafIndex) => {
      const path = await pathOf(addNoteLogs(emptyIndex(), FIVE_LOGS), leafIndex);

      expect(path.leafIndex).toBe(leafIndex);
      expect(path.commitment).toBe(leaf(leafIndex));
      expect(path.noteCount).toBe(5);
      expect(path.root).toBe(FIVE.root);
      expect(path.path).toHaveLength(NOTE_TREE_DEPTH);
      expect(path.path).toStrictEqual(
        FIVE.paths.find((vector) => vector.index === leafIndex)?.steps,
      );
      expect(libraryRoot(path)).toBe(FIVE.root);
    },
  );

  it("serves a path to the root of the moment, after more notes are committed", async () => {
    const three = addNoteLogs(emptyIndex(), FIVE_LOGS.slice(0, 3));
    const five = addNoteLogs(three, FIVE_LOGS.slice(3));

    expect(libraryRoot(await pathOf(three, 0))).toBe(treeWith(3).root);
    expect(libraryRoot(await pathOf(five, 0))).toBe(FIVE.root);
  });

  it("gives status 404 for a leaf that is not in the tree yet", async () => {
    const { status, body } = await getJson(addNoteLogs(emptyIndex(), FIVE_LOGS), "/path/5");

    expect(status).toBe(404);
    expect(body).toMatchObject({ error: "LeafNotFound", noteCount: 5 });
  });

  it.each(["-1", "0x1", "abc", "1048576"])("gives status 400 for leaf %s", async (leafIndex) => {
    const { status, body } = await getJson(
      addNoteLogs(emptyIndex(), FIVE_LOGS),
      `/path/${leafIndex}`,
    );

    expect(status).toBe(400);
    expect(body).toMatchObject({ error: "InvalidLeafIndex" });
  });
});

describe("the note index", () => {
  it("starts with the root of the empty tree", () => {
    expect(emptyIndex().root).toBe(treeWith(0).root);
    expect(emptyIndex().status).toBe("synced");
  });

  it("gives the same tree when the notes come one log at a time or all at once", () => {
    const oneByOne = FIVE_LOGS.reduce((index, log) => addNoteLogs(index, [log]), emptyIndex());

    expect(oneByOne.root).toBe(addNoteLogs(emptyIndex(), FIVE_LOGS).root);
    expect(oneByOne.root).toBe(FIVE.root);
  });

  it("keeps its input unchanged", () => {
    const three = addNoteLogs(emptyIndex(), FIVE_LOGS.slice(0, 3));

    addNoteLogs(three, FIVE_LOGS.slice(3));

    expect(three.notes).toHaveLength(3);
    expect(three.root).toBe(treeWith(3).root);
  });

  it.each([
    ["gap", [FIVE_LOGS[0], FIVE_LOGS[2]]],
    ["root", [commitLog(0, 1, treeWith(2).root)]],
    ["shape", [{ ...commitLog(0, 1, treeWith(1).root), memos: [] }]],
    ["shape", [{ ...commitLog(0, 0, treeWith(0).root) }]],
    [
      "commitment",
      [{ ...commitLog(0, 1, treeWith(1).root), commitments: [`0x${"ff".repeat(48)}`] }],
    ],
    ["commitment", [{ ...commitLog(0, 1, treeWith(1).root), commitments: ["0x1234"] }]],
  ] as const)(
    "stops at a %s and keeps the notes before it",
    (reason, logs: ReadonlyArray<NotesCommittedLog | undefined>) => {
      const before = addNoteLogs(
        emptyIndex(),
        logs.slice(0, -1).flatMap((log) => (log === undefined ? [] : [log])),
      );
      const last = logs.at(-1) ?? expect.fail("no log");

      const after = addNoteLogs(addNoteLogs(before, [last]), FIVE_LOGS);

      expect(after.status).toBe("diverged");
      expect(after.status === "diverged" ? after.divergence.reason : undefined).toBe(reason);
      expect(after.notes).toStrictEqual(before.notes);
      expect(after.root).toBe(before.root);
    },
  );

  it("keeps the notes of a log that the chain moved to a later block, and takes the new block", () => {
    const three = addNoteLogs(emptyIndex(), FIVE_LOGS.slice(0, 3));
    const moved = {
      ...commitLog(1, 1, treeWith(2).root, 30n),
      transactionHash: `0x${"ef".repeat(32)}` as const,
    };

    const after = addNoteLogs(three, [moved, ...FIVE_LOGS.slice(3)]);

    expect(after.status).toBe("synced");
    expect(after.root).toBe(FIVE.root);
    expect(after.notes[1]).toMatchObject({
      blockNumber: 30n,
      transactionHash: moved.transactionHash,
    });
    expect(after.notes[0]).toMatchObject({ blockNumber: 10n, transactionHash: TX_HASH });
  });

  it.each([
    ["commitment", { commitments: [leaf(2)] }],
    ["memo", { memos: [memoOf(2)] }],
  ])("stops at a log for a leaf that it has, with another %s", (_, change) => {
    const three = addNoteLogs(emptyIndex(), FIVE_LOGS.slice(0, 3));

    const after = addNoteLogs(three, [{ ...commitLog(1, 1, treeWith(2).root), ...change }]);

    expect(after.status === "diverged" ? after.divergence.reason : after.status).toBe("conflict");
    expect(after.notes).toStrictEqual(three.notes);
  });

  it("answers status 503 with NotesOutOfSync after it stops", async () => {
    const diverged = addNoteLogs(emptyIndex(), [
      FIVE_LOGS[0] ?? expect.fail("no log"),
      FIVE_LOGS[2] ?? expect.fail("no log"),
    ]);

    const notes = await getJson(diverged, "/notes");
    const path = await getJson(diverged, "/path/0");

    expect(notes.status).toBe(503);
    expect(notes.body).toMatchObject({ error: "NotesOutOfSync", reason: "gap", blockNumber: "12" });
    expect(path.status).toBe(503);
    expect(path.body).toMatchObject({ error: "NotesOutOfSync" });
  });

  it("answers status 503 with NotesNotIndexed when it follows no Pool", async () => {
    const notes = await getJson(undefined, "/notes");
    const path = await getJson(undefined, "/path/0");

    expect([notes.status, path.status]).toStrictEqual([503, 503]);
    expect(notes.body).toMatchObject({ error: "NotesNotIndexed" });
    expect(path.body).toMatchObject({ error: "NotesNotIndexed" });
  });
});

describe("GET /health", () => {
  it("shows the last Pool block and the note tree", async () => {
    const response = await appWith(addNoteLogs(emptyIndex(), FIVE_LOGS), 42n).request("/health");

    expect(await response.json()).toStrictEqual({
      service: "indexer",
      status: "ok",
      directoryBlock: null,
      poolBlock: "42",
      notes: { status: "synced", noteCount: 5, root: FIVE.root },
    });
  });

  it("is degraded when the note tree stops because a log does not fit", async () => {
    const diverged = addNoteLogs(emptyIndex(), [
      FIVE_LOGS[0] ?? expect.fail("no log"),
      FIVE_LOGS[2] ?? expect.fail("no log"),
    ]);
    const response = await appWith(diverged).request("/health");

    expect(await response.json()).toMatchObject({
      service: "indexer",
      status: "degraded",
      notes: { status: "diverged", noteCount: 1 },
    });
  });

  it("shows null for the notes when it follows no Pool", async () => {
    const response = await appWith(undefined).request("/health");

    expect(await response.json()).toMatchObject({ poolBlock: null, notes: null });
  });
});

describe("the NotesCommitted event", () => {
  it("has the documented topic", () => {
    expect(toEventSelector(NOTES_COMMITTED_EVENT)).toBe(
      "0x2211a4d44df55cbe2b153f8ecefaa27bb8ea7f0ca827c8a7faecb044036b1589",
    );
  });
});
