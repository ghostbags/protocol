import { readFileSync } from "node:fs";
import {
  appendLeaves,
  EMPTY_NOTE_TREE,
  noteTreeRoot,
  parseNoteTreeVectors,
} from "@ghostbags/crypto";
import type { NoteTree, NoteTreeVector } from "@ghostbags/crypto";
import { Result } from "better-result";
import type { Address, Hex } from "viem";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import {
  addPoolLogs,
  ChainReadError,
  emptyNoteIndex,
  emptyPoolView,
  loadCryptoLibrary,
  poolTransactChain,
  RECENT_ROOTS,
} from "../src/index.ts";
import type { PoolChain, PoolLog, PoolState, PoolView, TransactChain } from "../src/index.ts";

const vectors = parseNoteTreeVectors(
  readFileSync(new URL("../../../vectors/note-trees.json", import.meta.url), "utf8"),
).match({ ok: (parsed) => parsed, err: (error) => expect.fail(error.message) });

const treeWith = (size: number): NoteTreeVector =>
  vectors.find((vector) => vector.leaves.length === size) ?? expect.fail(`No tree of ${size}.`);

const FIVE = treeWith(5);

const leaf = (index: number): Hex => FIVE.leaves[index] ?? expect.fail(`No leaf ${index}.`);

const txHash = (group: number): Hex => `0x${group.toString(16).padStart(64, "0")}`;

const memoOf = (index: number): Hex => `0x11${index.toString(16).padStart(2, "0").repeat(100)}`;

const GROUPS: ReadonlyArray<ReadonlyArray<number>> = [[0], [1], [2], [3, 4]];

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

const notesLog = (
  leaves: ReadonlyArray<number>,
  group: number,
  newRoot: Hex = treeWith((leaves.at(-1) ?? 0) + 1).root,
): PoolLog => ({
  kind: "notes",
  notes: {
    firstLeafIndex: BigInt(leaves[0] ?? 0),
    commitments: leaves.map(leaf),
    memos: leaves.map(memoOf),
    newRoot,
    blockNumber: BigInt(10 + group),
    transactionHash: txHash(group),
  },
});

const startView = (): PoolView => emptyPoolView(emptyNoteIndex().unwrap());

const viewAfter = (groups: ReadonlyArray<ReadonlyArray<number>>): PoolView =>
  addPoolLogs(
    startView(),
    groups.map((leaves, group) => notesLog(leaves, group)),
  );

const FULL_VIEW = (): PoolView => viewAfter(GROUPS);

const readsAt = (state: () => PoolState): Pick<PoolChain, "readState" | "spent" | "assetOf"> => ({
  readState: () => Promise.resolve(Result.ok(state())),
  spent: (nullifier) => Promise.resolve(Result.ok(nullifier.endsWith("01"))),
  assetOf: () => Promise.resolve(Result.ok(1)),
});

type Chain = { readonly chain: TransactChain; readonly sleeps: () => number };

const chainOf = (
  reads: Pick<PoolChain, "readState" | "spent" | "assetOf">,
  view: () => PoolView,
  retries = 0,
): Chain => {
  let sleeps = 0;
  const chain = poolTransactChain({
    chainId: 1952n,
    pool: POOL,
    chain: {
      ...reads,
      quoteUnshield: () => expect.fail("This test reads no unshield fees."),
      poolCanPay: () => expect.fail("This test checks no token transfers."),
    },
    view,
    retries,
    retryMs: 1,
    sleep: () => {
      sleeps += 1;
      return Promise.resolve();
    },
  });
  return { chain, sleeps: () => sleeps };
};

const lower = (values: ReadonlyArray<Hex>): ReadonlyArray<string> =>
  values.map((value) => value.toLowerCase());

const prefixed = (value: string): Hex => `0x${value}`;

const rootOf = (tree: NoteTree): Hex => prefixed(noteTreeRoot(tree).unwrap());

describe("the pool view of a verifier node", () => {
  it("keeps the root after each NotesCommitted log as a recent root", () => {
    expect(lower(FULL_VIEW().recentRoots)).toEqual(lower(ROOTS_AFTER_GROUPS));
  });

  it("keeps only the last 100 roots, as the Pool does", () => {
    const count = RECENT_ROOTS + 1;
    let tree = EMPTY_NOTE_TREE;
    const logs: Array<PoolLog> = [];
    const roots: Array<Hex> = [rootOf(tree)];
    for (let index = 0; index < count; index += 1) {
      tree = appendLeaves(tree, [leaf(index % 5).slice(2)]).unwrap();
      roots.push(rootOf(tree));
      logs.push({
        kind: "notes",
        notes: {
          firstLeafIndex: BigInt(index),
          commitments: [leaf(index % 5)],
          memos: [memoOf(index)],
          newRoot: rootOf(tree),
          blockNumber: BigInt(index + 1),
          transactionHash: txHash(index),
        },
      });
    }
    const view = addPoolLogs(startView(), logs);
    expect(view.recentRoots).toHaveLength(RECENT_ROOTS);
    expect(lower(view.recentRoots)).toEqual(lower(roots.slice(-RECENT_ROOTS)));
  });
});

describe("the transact chain of a verifier node", () => {
  it("gives the tree, the recent roots and the nonce when its logs reach the root of the Pool", async () => {
    const { chain } = chainOf(
      readsAt(() => ({ nonce: 4n, root: FIVE.root })),
      FULL_VIEW,
    );
    const snapshot = (await chain.view()).unwrap();
    expect(snapshot.nonce).toBe(4n);
    expect(snapshot.root).toBe(FIVE.root);
    expect(snapshot.tree.size).toBe(5);
    expect(lower(snapshot.recentRoots)).toEqual(lower(ROOTS_AFTER_GROUPS));
  });

  it("waits until its Pool logs reach the root of the Pool", async () => {
    const behind = viewAfter(GROUPS.slice(0, 3));
    const full = FULL_VIEW();
    let reads = 0;
    const { chain, sleeps } = chainOf(
      readsAt(() => ({ nonce: 4n, root: FIVE.root })),
      () => {
        reads += 1;
        return reads < 3 ? behind : full;
      },
      5,
    );
    const snapshot = (await chain.view()).unwrap();
    expect(snapshot.tree.size).toBe(5);
    expect(sleeps()).toBe(2);
  });

  it("refuses when its Pool logs do not give the root of the Pool", async () => {
    const behind = viewAfter(GROUPS.slice(0, 3));
    const { chain, sleeps } = chainOf(
      readsAt(() => ({ nonce: 4n, root: FIVE.root })),
      () => behind,
      2,
    );
    const snapshot = await chain.view();
    expect(Result.isError(snapshot) && snapshot.error._tag).toBe("ChainReadError");
    expect(sleeps()).toBe(3);
  });

  it("refuses a note tree that stopped at a log with a wrong root", async () => {
    const stopped = addPoolLogs(startView(), [notesLog([0], 0, FIVE.root)]);
    expect(stopped.notes.status).toBe("diverged");
    const { chain } = chainOf(
      readsAt(() => ({ nonce: 1n, root: FIVE.root })),
      () => stopped,
    );
    const snapshot = await chain.view();
    expect(Result.isError(snapshot) && snapshot.error._tag).toBe("ChainReadError");
  });

  it("passes on the read errors of the chain", async () => {
    const { chain } = chainOf(
      {
        ...readsAt(() => ({ nonce: 0n, root: FIVE.root })),
        readState: () =>
          Promise.resolve(Result.err(new ChainReadError({ message: "down", cause: undefined }))),
      },
      FULL_VIEW,
    );
    const snapshot = await chain.view();
    expect(Result.isError(snapshot) && snapshot.error.message).toBe("down");
  });

  it("reads the state again after a failed read, because a public RPC can lag behind its own latest block", async () => {
    let reads = 0;
    const { chain, sleeps } = chainOf(
      {
        ...readsAt(() => ({ nonce: 4n, root: FIVE.root })),
        readState: () => {
          reads += 1;
          return Promise.resolve(
            reads < 3
              ? Result.err(
                  new ChainReadError({ message: "block is out of range", cause: undefined }),
                )
              : Result.ok({ nonce: 4n, root: FIVE.root }),
          );
        },
      },
      FULL_VIEW,
      5,
    );
    const snapshot = (await chain.view()).unwrap();
    expect(snapshot.nonce).toBe(4n);
    expect(sleeps()).toBe(2);
  });

  it("gives the last read error when every try fails", async () => {
    const { chain, sleeps } = chainOf(
      {
        ...readsAt(() => ({ nonce: 0n, root: FIVE.root })),
        readState: () =>
          Promise.resolve(Result.err(new ChainReadError({ message: "down", cause: undefined }))),
      },
      FULL_VIEW,
      2,
    );
    const snapshot = await chain.view();
    expect(Result.isError(snapshot) && snapshot.error.message).toBe("down");
    expect(sleeps()).toBe(3);
  });

  it("reads the spent state of both nullifiers", async () => {
    const { chain } = chainOf(
      readsAt(() => ({ nonce: 0n, root: FIVE.root })),
      FULL_VIEW,
    );
    const spent = await chain.spent([`0x${"00".repeat(47)}01`, `0x${"00".repeat(48)}`]);
    expect(spent.unwrap()).toEqual([true, false]);
  });
});
