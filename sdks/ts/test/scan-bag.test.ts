import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { noteTree, noteTreeRoot, sealShieldNote } from "@ghostbags/crypto";
import { nullifier } from "@orbinum/crypto";
import { decodeFunctionData, encodeFunctionResult, getAddress, parseAbi } from "viem";
import type { Hex } from "viem";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import { scanBag } from "../src/actions/index.ts";
import { xLayerTestnet } from "../src/chains/index.ts";
import type { GhostChain } from "../src/chains/index.ts";
import {
  bagBalance,
  bagSeedToMnemonic,
  createGhostClient,
  custom,
  fallback,
  http,
  isGhostBagsError,
  loadCrypto,
  mnemonicToBagSeed,
  openBag,
} from "../src/index.ts";
import type { Bag, BagState, Fetch, GhostBagsError, ServiceTransport } from "../src/index.ts";

const POOL = "0x00000000000000000000000000000000000000b0";
const SETTINGS = "0x00000000000000000000000000000000000000c0";
const TOKEN_A = getAddress("0x00000000000000000000000000000000000000a1");
const TOKEN_B = getAddress("0x00000000000000000000000000000000000000a2");
const INDEXER = "https://indexer.example";
const TX_HASH: Hex = `0x${"ab".repeat(32)}`;
const BLINDING = "07000000".repeat(12);

const chainAbi = parseAbi([
  "function isRecentRoot(bytes root) view returns (bool)",
  "function nullifierSpent(bytes nullifier) view returns (bool)",
  "function settings() view returns (address)",
  "function tokens() view returns (address[])",
  "function assetOf(address token) view returns (uint32)",
]);

type Leaf = { readonly commitment: string; readonly memo: Hex };

type ChainView = {
  readonly recentRoots: ReadonlyArray<string>;
  readonly spent?: ReadonlyArray<string>;
  readonly spendable?: boolean;
};

type RpcCall = { readonly method: string; readonly params?: unknown };

const bag = (fill: number): Bag => openBag(new Uint8Array(32).fill(fill));

const shieldLeaf = (owner: Bag, messageNumber: number, value: bigint, asset = 1): Leaf => {
  const sealed = sealShieldNote({ bag: owner, asset, value, messageNumber, blinding: BLINDING });
  return sealed.match({
    ok: (note) => ({ commitment: note.commitment, memo: note.memo }),
    err: (error) => expect.fail(error.message),
  });
};

const rootOf = (leaves: ReadonlyArray<Leaf>): string =>
  noteTree(leaves.map((leaf) => leaf.commitment))
    .andThen(noteTreeRoot)
    .match({ ok: (root) => root, err: (error) => expect.fail(error.message) });

const callData = (params: unknown): Hex => {
  const [call]: ReadonlyArray<unknown> = Array.isArray(params) ? params : [];
  return typeof call === "object" &&
    call !== null &&
    "data" in call &&
    typeof call.data === "string"
    ? `0x${call.data.slice(2)}`
    : expect.fail("eth_call without data");
};

const answerCall = (view: ChainView, data: Hex): Hex => {
  const call = decodeFunctionData({ abi: chainAbi, data });
  switch (call.functionName) {
    case "isRecentRoot":
      return encodeFunctionResult({
        abi: chainAbi,
        functionName: "isRecentRoot",
        result: view.recentRoots.includes(call.args[0].slice(2)),
      });
    case "nullifierSpent":
      return encodeFunctionResult({
        abi: chainAbi,
        functionName: "nullifierSpent",
        result: (view.spent ?? []).includes(call.args[0].slice(2)),
      });
    case "settings":
      return encodeFunctionResult({ abi: chainAbi, functionName: "settings", result: SETTINGS });
    case "tokens":
      return encodeFunctionResult({
        abi: chainAbi,
        functionName: "tokens",
        result: [TOKEN_A, TOKEN_B],
      });
    case "assetOf":
      return encodeFunctionResult({
        abi: chainAbi,
        functionName: "assetOf",
        result: call.args[0] === TOKEN_A ? 1 : 2,
      });
    default: {
      const unreachable: never = call;
      return unreachable;
    }
  }
};

const executionReverted = (): Error => Object.assign(new Error("execution reverted"), { code: 3 });

const chainWithPool: GhostChain = {
  ...xLayerTestnet,
  contracts: { multicall3: xLayerTestnet.contracts.multicall3, ghostPool: { address: POOL } },
};

const clientWith = (view: ChainView, indexer: ServiceTransport | undefined) => {
  const calls: Array<string> = [];
  const request = ({ method, params }: RpcCall): Promise<Hex> => {
    if (method !== "eth_call") {
      return Promise.reject(new Error(`unexpected ${method}`));
    }
    const data = callData(params);
    const name = decodeFunctionData({ abi: chainAbi, data }).functionName;
    calls.push(name);
    return name === "nullifierSpent" && view.spendable === false
      ? Promise.reject(executionReverted())
      : Promise.resolve(answerCall(view, data));
  };
  return {
    calls,
    client: createGhostClient({
      chain: chainWithPool,
      transport: custom({ request }),
      ...(indexer === undefined ? null : { indexer }),
    }),
  };
};

const wireNote = (leaf: Leaf, leafIndex: number) => ({
  leafIndex,
  commitment: `0x${leaf.commitment}`,
  memo: leaf.memo,
  blockNumber: String(100 + leafIndex),
  transactionHash: TX_HASH,
});

type IndexerOptions = {
  readonly pageSize?: number;
  readonly root?: string;
  readonly status?: number;
};

const indexerOf = (leaves: ReadonlyArray<Leaf>, options: IndexerOptions = {}) => {
  const paths: Array<string> = [];
  const pageSize = options.pageSize ?? 1000;
  const fetch: Fetch = async (input) => {
    const url = new URL(String(input));
    paths.push(`${url.pathname}${url.search}`);
    const from = Number(url.searchParams.get("from") ?? "0");
    const end = Math.min(from + pageSize, leaves.length);
    const page = {
      from,
      noteCount: leaves.length,
      root: `0x${options.root ?? rootOf(leaves)}`,
      next: end < leaves.length ? end : null,
      notes: leaves.slice(from, end).map((leaf, at) => wireNote(leaf, from + at)),
    };
    return Response.json(page, { status: options.status ?? 200 });
  };
  return { paths, indexer: http(INDEXER, { fetch }) };
};

const rejectionOf = <Value>(run: () => Promise<Value>): Promise<GhostBagsError> =>
  run().then(
    () => expect.fail("the action should reject"),
    (error: unknown) =>
      isGhostBagsError(error) ? error : expect.fail(`not a Ghost Bags error: ${String(error)}`),
  );

const scanOnce = async (
  owner: Bag,
  leaves: ReadonlyArray<Leaf>,
  view: Partial<ChainView> = {},
  state?: BagState,
): Promise<BagState> => {
  const { indexer } = indexerOf(leaves);
  const { client } = clientWith({ recentRoots: [rootOf(leaves)], ...view }, indexer);
  return scanBag(client, state === undefined ? { bag: owner } : { bag: owner, state });
};

beforeAll(async () => {
  const require = createRequire(import.meta.url);
  await loadCrypto({
    wasm: readFileSync(require.resolve("@orbinum/crypto/orbinum_crypto_bg.wasm")),
  });
});

describe("scanBag", () => {
  it("finds the notes of the bag's shields and shows the bag balance of each token", async () => {
    const mine = bag(0x03);
    const other = bag(0x7f);
    const leaves = [
      shieldLeaf(mine, 1, 99_600n),
      shieldLeaf(other, 1, 5000n),
      shieldLeaf(mine, 2, 250_000n),
      shieldLeaf(mine, 3, 7n, 2),
    ];

    const state = await scanOnce(mine, leaves);

    expect(state.notes.map((note) => [note.leafIndex, note.token, note.value])).toStrictEqual([
      [0, TOKEN_A, 99_600n],
      [2, TOKEN_A, 250_000n],
      [3, TOKEN_B, 7n],
    ]);
    expect(bagBalance(state, TOKEN_A)).toBe(349_600n);
    expect(bagBalance(state, TOKEN_B)).toBe(7n);
    expect(state.notes.every((note) => !note.spent)).toBe(true);
  });

  it("gives a note with its commitment, nullifier, memo and where it was committed", async () => {
    const mine = bag(0x03);
    const leaf = shieldLeaf(mine, 1, 99_600n);

    const state = await scanOnce(mine, [leaf]);

    expect(state.notes).toStrictEqual([
      {
        leafIndex: 0,
        commitment: `0x${leaf.commitment}`,
        nullifier: `0x${nullifier(leaf.commitment, mine.spendingKey)}`,
        token: TOKEN_A,
        asset: 1,
        value: 99_600n,
        blinding: BLINDING,
        channel: "self",
        messageNumber: 1,
        blockNumber: 100n,
        transactionHash: TX_HASH,
        spent: false,
      },
    ]);
  });

  it("finds the same notes for a bag restored from its 24 words", async () => {
    const seed = new Uint8Array(32).fill(0x03);
    const leaves = [shieldLeaf(openBag(seed), 1, 99_600n), shieldLeaf(openBag(seed), 2, 1n)];
    const restored = openBag(mnemonicToBagSeed(bagSeedToMnemonic(seed)));

    expect(await scanOnce(restored, leaves)).toStrictEqual(await scanOnce(openBag(seed), leaves));
  });

  it("drops a memo whose note does not match the leaf commitment", async () => {
    const mine = bag(0x03);
    const real = shieldLeaf(mine, 1, 10n);
    const fake = { ...shieldLeaf(mine, 2, 1_000_000n), commitment: real.commitment };
    const copied = { ...real, commitment: shieldLeaf(bag(0x7f), 1, 1n).commitment };

    const state = await scanOnce(mine, [real, fake, copied]);

    expect(state.notes.map((note) => note.leafIndex)).toStrictEqual([0]);
    expect(bagBalance(state, TOKEN_A)).toBe(10n);
  });

  it("counts a note once when a copy of its memo and commitment is at a later leaf", async () => {
    const mine = bag(0x03);
    const leaf = shieldLeaf(mine, 1, 10n);

    const state = await scanOnce(mine, [leaf, leaf]);

    expect(state.notes.map((note) => note.leafIndex)).toStrictEqual([0]);
    expect(bagBalance(state, TOKEN_A)).toBe(10n);
  });

  it("keeps the next message number of the self channel after the highest one it finds", async () => {
    const mine = bag(0x03);
    const leaves = [shieldLeaf(mine, 1, 1n), shieldLeaf(mine, 4, 4n), shieldLeaf(mine, 2, 2n)];

    const state = await scanOnce(mine, leaves);

    expect(state.channels.self.nextMessage).toBe(5);
    expect(state.notes.map((note) => note.messageNumber)).toStrictEqual([1, 4, 2]);
  });

  it("starts with message number 1 and no notes for a bag with no shields", async () => {
    const state = await scanOnce(bag(0x03), [shieldLeaf(bag(0x7f), 1, 1n)]);

    expect(state.channels.self.nextMessage).toBe(1);
    expect(state.notes).toStrictEqual([]);
    expect(bagBalance(state, TOKEN_A)).toBe(0n);
  });

  it("reads every page of notes", async () => {
    const mine = bag(0x03);
    const leaves = [1, 2, 3, 4, 5].map((n) => shieldLeaf(mine, n, BigInt(n)));
    const { paths, indexer } = indexerOf(leaves, { pageSize: 2 });
    const { client } = clientWith({ recentRoots: [rootOf(leaves)] }, indexer);

    const state = await scanBag(client, { bag: mine });

    expect(paths).toStrictEqual(["/notes?from=0", "/notes?from=2", "/notes?from=4"]);
    expect(bagBalance(state, TOKEN_A)).toBe(15n);
  });

  it("goes on from the state it gave before and reads only the new notes", async () => {
    const mine = bag(0x03);
    const leaves = [
      shieldLeaf(mine, 1, 1n),
      shieldLeaf(bag(0x7f), 1, 1n),
      shieldLeaf(mine, 2, 20n),
      shieldLeaf(mine, 3, 300n),
    ];
    const before = await scanOnce(mine, leaves.slice(0, 2));
    const { paths, indexer } = indexerOf(leaves);
    const { client } = clientWith({ recentRoots: [rootOf(leaves)] }, indexer);

    const after = await scanBag(client, { bag: mine, state: before });

    expect(paths).toStrictEqual(["/notes?from=2"]);
    expect(after).toStrictEqual(await scanOnce(mine, leaves));
    expect(before.notes).toHaveLength(1);
  });

  it("marks a note spent when the Pool has its nullifier, and leaves it out of the balance", async () => {
    const mine = bag(0x03);
    const leaves = [shieldLeaf(mine, 1, 10n), shieldLeaf(mine, 2, 20n)];
    const spent =
      leaves[0] === undefined ? [] : [nullifier(leaves[0].commitment, mine.spendingKey)];

    const state = await scanOnce(mine, leaves, { spent });

    expect(state.notes.map((note) => note.spent)).toStrictEqual([true, false]);
    expect(bagBalance(state, TOKEN_A)).toBe(20n);
  });

  it("reads the spent status of the unspent notes again on the next scan", async () => {
    const mine = bag(0x03);
    const leaves = [shieldLeaf(mine, 1, 10n)];
    const before = await scanOnce(mine, leaves);
    const spent = [nullifier(leaves[0]?.commitment ?? "", mine.spendingKey)];

    const after = await scanOnce(mine, leaves, { spent }, before);

    expect(after.notes.map((note) => note.spent)).toStrictEqual([true]);
    expect(bagBalance(after, TOKEN_A)).toBe(0n);
  });

  it("shows every note unspent on a Pool that cannot spend notes yet", async () => {
    const mine = bag(0x03);
    const leaves = [shieldLeaf(mine, 1, 10n)];

    const state = await scanOnce(mine, leaves, { spendable: false });

    expect(state.notes.map((note) => note.spent)).toStrictEqual([false]);
    expect(bagBalance(state, TOKEN_A)).toBe(10n);
  });

  it("rejects notes whose root is not the root of the indexer answer", async () => {
    const mine = bag(0x03);
    const leaves = [shieldLeaf(mine, 1, 10n)];
    const wrongRoot = rootOf([shieldLeaf(mine, 2, 11n)]);
    const { indexer } = indexerOf(leaves, { root: wrongRoot });
    const { client } = clientWith({ recentRoots: [wrongRoot] }, indexer);

    const error = await rejectionOf(() => scanBag(client, { bag: mine }));

    expect(error).toMatchObject({ _tag: "InvalidIndexerNotesError", reason: "root" });
  });

  it("rejects notes whose root is not a recent root of the Pool", async () => {
    const mine = bag(0x03);
    const { indexer } = indexerOf([shieldLeaf(mine, 1, 10n)]);
    const { client } = clientWith({ recentRoots: [] }, indexer);

    const error = await rejectionOf(() => scanBag(client, { bag: mine }));

    expect(error).toMatchObject({ _tag: "InvalidIndexerNotesError", reason: "unknown-root" });
  });

  it("rejects a page whose notes do not start at the leaf it asked for", async () => {
    const mine = bag(0x03);
    const leaves = [shieldLeaf(mine, 1, 10n), shieldLeaf(mine, 2, 10n)];
    const fetch: Fetch = async () =>
      Response.json({
        from: 0,
        noteCount: 2,
        root: `0x${rootOf(leaves)}`,
        next: null,
        notes: [wireNote(leaves[1] ?? expect.fail("no leaf"), 1)],
      });
    const { client } = clientWith({ recentRoots: [rootOf(leaves)] }, http(INDEXER, { fetch }));

    const error = await rejectionOf(() => scanBag(client, { bag: mine }));

    expect(error).toMatchObject({ _tag: "InvalidIndexerNotesError", reason: "page" });
  });

  it("keeps the state when the indexer has fewer notes than the state", async () => {
    const mine = bag(0x03);
    const leaves = [shieldLeaf(mine, 1, 10n), shieldLeaf(mine, 2, 10n)];
    const before = await scanOnce(mine, leaves);
    const { indexer } = indexerOf(leaves.slice(0, 1));
    const { client } = clientWith({ recentRoots: [rootOf(leaves)] }, indexer);

    expect(await scanBag(client, { bag: mine, state: before })).toStrictEqual(before);
  });

  it("uses the next indexer when the first one fails", async () => {
    const mine = bag(0x03);
    const leaves = [shieldLeaf(mine, 1, 10n)];
    const down = indexerOf(leaves, { status: 503 });
    const up = indexerOf(leaves);
    const indexer = fallback([
      http("https://down.example", { fetch: down.indexer.fetch ?? globalThis.fetch }),
      http(INDEXER, { fetch: up.indexer.fetch ?? globalThis.fetch }),
    ]);
    const { client } = clientWith({ recentRoots: [rootOf(leaves)] }, indexer);

    expect(bagBalance(await scanBag(client, { bag: mine }), TOKEN_A)).toBe(10n);
  });

  it("rejects with IndexerUnavailableError when no indexer answers", async () => {
    const { indexer } = indexerOf([], { status: 500 });
    const { client } = clientWith({ recentRoots: [] }, indexer);

    const error = await rejectionOf(() => scanBag(client, { bag: bag(0x03) }));

    expect(error).toMatchObject({ _tag: "IndexerUnavailableError" });
  });

  it("rejects with ServiceNotConfiguredError when the client has no indexer", async () => {
    const { calls, client } = clientWith({ recentRoots: [] }, undefined);

    const error = await rejectionOf(() => scanBag(client, { bag: bag(0x03) }));

    expect(error).toMatchObject({ _tag: "ServiceNotConfiguredError", service: "indexer" });
    expect(calls).toStrictEqual([]);
  });

  it("rejects the state of another bag", async () => {
    const leaves = [shieldLeaf(bag(0x03), 1, 10n)];
    const state = await scanOnce(bag(0x03), leaves);

    const error = await rejectionOf(() => scanOnce(bag(0x7f), leaves, {}, state));

    expect(error).toMatchObject({ _tag: "BagStateMismatchError", field: "owner" });
  });

  it("rejects the state of another Pool", async () => {
    const leaves = [shieldLeaf(bag(0x03), 1, 10n)];
    const state = await scanOnce(bag(0x03), leaves);
    const moved = { ...state, pool: TOKEN_A };

    const error = await rejectionOf(() => scanOnce(bag(0x03), leaves, {}, moved));

    expect(error).toMatchObject({ _tag: "BagStateMismatchError", field: "pool" });
  });

  it("reads the tokens of the pool settings only when it finds a note of a new asset", async () => {
    const mine = bag(0x03);
    const leaves = [shieldLeaf(mine, 1, 10n), shieldLeaf(mine, 2, 20n)];
    const before = await scanOnce(mine, leaves.slice(0, 1));
    const { indexer } = indexerOf(leaves);
    const { calls, client } = clientWith({ recentRoots: [rootOf(leaves)] }, indexer);

    await scanBag(client, { bag: mine, state: before });

    expect(calls.toSorted()).toStrictEqual(["isRecentRoot", "nullifierSpent", "nullifierSpent"]);
  });

  it("rejects a note whose asset has no token in the pool settings", async () => {
    const mine = bag(0x03);
    const leaves = [shieldLeaf(mine, 1, 10n, 3)];
    const { indexer } = indexerOf(leaves);
    const { client } = clientWith({ recentRoots: [rootOf(leaves)] }, indexer);

    const error = await rejectionOf(() => scanBag(client, { bag: mine }));

    expect(error).toMatchObject({ _tag: "UnknownAssetError", asset: 3 });
  });

  it("keeps the state it gets", async () => {
    const mine = bag(0x03);
    const leaves = [shieldLeaf(mine, 1, 10n), shieldLeaf(mine, 2, 10n)];
    const before = await scanOnce(mine, leaves.slice(0, 1));
    const copy = structuredClone(before);

    await scanOnce(mine, leaves, { spent: [] }, before);

    expect(before).toStrictEqual(copy);
  });
});
