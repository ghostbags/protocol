import { readFileSync } from "node:fs";
import { parseNoteTreeVectors } from "@ghostbags/crypto";
import type { NoteTreeVector } from "@ghostbags/crypto";
import { Result } from "better-result";
import type { Address, Hex } from "viem";
import { afterEach, beforeAll, describe, expect, it } from "vite-plus/test";
import {
  addNoteLogs,
  ChainReadError,
  createIndexerApp,
  EMPTY_BUNDLE_INDEX,
  emptyNoteIndex,
  indexerNotes,
  loadCryptoLibrary,
  poolTransactChain,
  serveApp,
} from "../src/index.ts";
import type {
  IndexedNote,
  NoteIndex,
  NotesCommittedLog,
  NotesSource,
  OnChainPool,
  PoolReads,
  RunningService,
  TransactChain,
} from "../src/index.ts";

const vectors = parseNoteTreeVectors(
  readFileSync(new URL("../../../vectors/note-trees.json", import.meta.url), "utf8"),
).match({ ok: (parsed) => parsed, err: (error) => expect.fail(error.message) });

const treeWith = (size: number): NoteTreeVector =>
  vectors.find((vector) => vector.leaves.length === size) ?? expect.fail(`No tree of ${size}.`);

const FIVE = treeWith(5);

const leaf = (index: number): Hex => FIVE.leaves[index] ?? expect.fail(`No leaf ${index}.`);

const txHash = (group: number): Hex => `0x${group.toString(16).padStart(64, "0")}`;

const GROUPS: ReadonlyArray<ReadonlyArray<number>> = [[0], [1], [2], [3, 4]];

const FIVE_NOTES: ReadonlyArray<IndexedNote> = GROUPS.flatMap((leaves, group) =>
  leaves.map((index) => ({
    leafIndex: index,
    commitment: leaf(index),
    transactionHash: txHash(group),
  })),
);

const ROOTS_AFTER_GROUPS: ReadonlyArray<Hex> = [
  treeWith(0).root,
  treeWith(1).root,
  treeWith(2).root,
  treeWith(3).root,
  FIVE.root,
];

const POOL: Address = "0x5eEd00000000000000000000000000000000a001";

beforeAll(async () => {
  (await loadCryptoLibrary()).unwrap();
});

const pagedSource =
  (notes: () => ReadonlyArray<IndexedNote>, pageSize: number): NotesSource =>
  (from) => {
    const all = notes();
    const page = all.filter((note) => note.leafIndex >= from).slice(0, pageSize);
    const next = from + page.length < all.length ? from + page.length : undefined;
    return Promise.resolve(Result.ok({ notes: page, next }));
  };

const fixedReads = (state: () => OnChainPool): PoolReads => ({
  chainId: () => Promise.resolve(Result.ok(1952n)),
  state: () => Promise.resolve(Result.ok(state())),
  spent: (nullifier) => Promise.resolve(Result.ok(nullifier.endsWith("01"))),
  assetOf: () => Promise.resolve(Result.ok(1)),
});

const chainOf = (reads: PoolReads, notes: NotesSource, retries = 0): TransactChain =>
  poolTransactChain({ chainId: 1952n, pool: POOL, reads, notes, retries, retryMs: 1 }).unwrap();

const lower = (values: ReadonlyArray<Hex>): ReadonlyArray<string> =>
  values.map((value) => value.toLowerCase());

describe("the pool view of a verifier node", () => {
  it("rebuilds the note tree from the notes and keeps the root after each transaction", async () => {
    const chain = chainOf(
      fixedReads(() => ({ nonce: 4n, root: FIVE.root })),
      pagedSource(() => FIVE_NOTES, 2),
    );
    const view = (await chain.view()).unwrap();
    expect(view.nonce).toBe(4n);
    expect(view.root).toBe(FIVE.root);
    expect(view.tree.size).toBe(5);
    expect(lower(view.recentRoots)).toEqual(lower(ROOTS_AFTER_GROUPS));
  });

  it("reads only the new notes when the Pool moves on", async () => {
    let known: ReadonlyArray<IndexedNote> = FIVE_NOTES.slice(0, 3);
    let root = treeWith(3).root;
    const asked: Array<number> = [];
    const source = pagedSource(() => known, 10);
    const chain = chainOf(
      fixedReads(() => ({ nonce: 3n, root })),
      (from) => {
        asked.push(from);
        return source(from);
      },
    );
    (await chain.view()).unwrap();
    known = FIVE_NOTES;
    root = FIVE.root;
    const view = (await chain.view()).unwrap();
    expect(asked).toEqual([0, 3]);
    expect(lower(view.recentRoots)).toEqual(lower(ROOTS_AFTER_GROUPS));
  });

  it("refuses notes that do not give the root of the Pool", async () => {
    const chain = chainOf(
      fixedReads(() => ({ nonce: 4n, root: FIVE.root })),
      pagedSource(() => FIVE_NOTES.slice(0, 3), 10),
      2,
    );
    const view = await chain.view();
    expect(Result.isError(view) && view.error._tag).toBe("ChainReadError");
  });

  it("passes on the read errors of the chain", async () => {
    const chain = chainOf(
      {
        ...fixedReads(() => ({ nonce: 0n, root: FIVE.root })),
        state: () =>
          Promise.resolve(Result.err(new ChainReadError({ message: "down", cause: undefined }))),
      },
      pagedSource(() => FIVE_NOTES, 10),
    );
    const view = await chain.view();
    expect(Result.isError(view) && view.error.message).toBe("down");
  });

  it("reads the spent state of both nullifiers", async () => {
    const chain = chainOf(
      fixedReads(() => ({ nonce: 0n, root: FIVE.root })),
      pagedSource(() => [], 10),
    );
    const spent = await chain.spent([`0x${"00".repeat(47)}01`, `0x${"00".repeat(48)}`]);
    expect(spent.unwrap()).toEqual([true, false]);
  });
});

const logOf = (leaves: ReadonlyArray<number>, group: number): NotesCommittedLog => ({
  firstLeafIndex: BigInt(leaves[0] ?? 0),
  commitments: leaves.map(leaf),
  memos: leaves.map((index): Hex => `0x11${index.toString(16).padStart(2, "0").repeat(100)}`),
  newRoot: treeWith((leaves.at(-1) ?? 0) + 1).root,
  blockNumber: BigInt(10 + group),
  transactionHash: txHash(group),
});

describe("the notes client of a verifier node", () => {
  let running: RunningService | undefined;

  afterEach(async () => {
    await running?.close();
    running = undefined;
  });

  it("reads the notes route of the Indexer", async () => {
    const empty: NoteIndex = emptyNoteIndex().unwrap();
    const notes = addNoteLogs(empty, GROUPS.map(logOf));
    expect(notes.status).toBe("synced");
    const served = await serveApp(
      createIndexerApp({
        bundles: () => EMPTY_BUNDLE_INDEX,
        directoryBlock: () => 20n,
        notes: () => notes,
        poolBlock: () => 20n,
      }),
      { hostname: "127.0.0.1", port: 0 },
    );
    running = served.unwrap();
    const chain = chainOf(
      fixedReads(() => ({ nonce: 4n, root: FIVE.root })),
      indexerNotes(`http://127.0.0.1:${running.port}/`),
    );
    const view = (await chain.view()).unwrap();
    expect(lower(view.recentRoots)).toEqual(lower(ROOTS_AFTER_GROUPS));
  });

  it("reports an Indexer that does not answer", async () => {
    const page = await indexerNotes("http://127.0.0.1:9")(0);
    expect(Result.isError(page) && page.error._tag).toBe("ChainReadError");
  });
});
