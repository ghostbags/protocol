import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { decodeViewKey } from "@ghostbags/crypto";
import { nullifier } from "@orbinum/crypto";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import { scanViewKey } from "../src/actions/index.ts";
import { xLayer } from "../src/chains/index.ts";
import { createGhostClient, custom, exportViewKey, loadCrypto } from "../src/index.ts";
import type { ViewNote, ViewState } from "../src/index.ts";
import {
  bag,
  chainWithPool,
  clientWith,
  indexerOf,
  leafAt,
  payment,
  rejectionOf,
  rootOf,
  scanOnce,
  send,
  shieldLeaf,
  TOKEN_A,
  TX_HASH,
  twoPayments,
} from "./fake-scan.ts";
import type { ChainView, Leaf } from "./fake-scan.ts";

beforeAll(async () => {
  const require = createRequire(import.meta.url);
  await loadCrypto({
    wasm: readFileSync(require.resolve("@orbinum/crypto/orbinum_crypto_bg.wasm")),
  });
});

const viewOnce = async (
  viewKey: string,
  leaves: ReadonlyArray<Leaf>,
  view: Partial<ChainView> = {},
  state?: ViewState,
): Promise<ViewState> => {
  const { indexer } = indexerOf(leaves);
  const { client } = clientWith({ recentRoots: [rootOf(leaves)], ...view }, indexer);
  return scanViewKey(client, state === undefined ? { viewKey } : { viewKey, state });
};

const summary = (notes: ReadonlyArray<ViewNote>) =>
  notes.map((note) => [note.leafIndex, note.direction, note.value, note.spent]);

describe("exportViewKey", () => {
  it("gives one gbview1. string with the owner, channels and known nullifiers, and no spending key", async () => {
    const mine = bag(0x03);
    const state = await scanOnce(mine, [shieldLeaf(mine, 1, 10n)]);

    const viewKey = exportViewKey(mine, state);
    const decoded = decodeViewKey(viewKey).unwrap();

    expect(viewKey.startsWith("gbview1.")).toBe(true);
    expect(decoded).toStrictEqual({
      chainId: state.chainId,
      pool: state.pool.toLowerCase(),
      owner: mine.owner,
      selfChannel: mine.selfChannel,
      channels: { self: { nextMessage: 2 }, inbound: [], outbound: [] },
      notes: state.notes.map((note) => ({
        commitment: note.commitment,
        nullifier: note.nullifier,
      })),
    });
    expect(JSON.stringify(decoded)).not.toContain(mine.spendingKey);
  });

  it("refuses the state of another Bag", async () => {
    const state = await scanOnce(bag(0x03), []);

    const error = await rejectionOf(async () => exportViewKey(bag(0x7f), state));

    expect(error).toMatchObject({ _tag: "BagStateMismatchError", field: "owner" });
  });
});

describe("scanViewKey", () => {
  it("lists the received notes of the Bag and which of them are spent", async () => {
    const mine = bag(0x03);
    const leaves = [
      shieldLeaf(mine, 1, 99_600n),
      shieldLeaf(bag(0x7f), 1, 5n),
      shieldLeaf(mine, 2, 7n, 2),
    ];
    const state = await scanOnce(mine, leaves);
    const spent = [nullifier(leafAt(leaves, 0).commitment, mine.spendingKey)];

    const viewed = await viewOnce(exportViewKey(mine, state), leaves, { spent });

    expect(summary(viewed.notes)).toStrictEqual([
      [0, "received", 99_600n, "spent"],
      [2, "received", 7n, "unspent"],
    ]);
    expect(viewed.notes[0]).toStrictEqual({
      direction: "received",
      leafIndex: 0,
      commitment: `0x${leafAt(leaves, 0).commitment}`,
      token: TOKEN_A,
      asset: 1,
      value: 99_600n,
      blinding: "07000000".repeat(12),
      channel: "self",
      messageNumber: 1,
      blockNumber: 100n,
      transactionHash: TX_HASH,
      spent: "spent",
    });
  });

  it("shows notes that arrive after the export with an unknown spent status", async () => {
    const mine = bag(0x03);
    const before = [shieldLeaf(mine, 1, 10n)];
    const viewKey = exportViewKey(mine, await scanOnce(mine, before));
    const later = [...before, shieldLeaf(mine, 2, 20n)];

    const viewed = await viewOnce(viewKey, later);

    expect(summary(viewed.notes)).toStrictEqual([
      [0, "received", 10n, "unspent"],
      [1, "received", 20n, "unknown"],
    ]);
  });

  it("shows the notes that the Bag sent on its channels and its change notes", async () => {
    const { sender, receiver, leaves, senderState } = await twoPayments();
    const state = await scanOnce(sender, leaves, {}, senderState);

    const viewed = await viewOnce(exportViewKey(sender, state), leaves);

    expect(summary(viewed.notes)).toStrictEqual([
      [0, "received", 100_000n, "unspent"],
      [1, "sent", 30_000n, "unknown"],
      [2, "received", 68_000n, "unspent"],
      [3, "sent", 20_000n, "unknown"],
      [4, "received", 46_000n, "unspent"],
    ]);
    expect(
      viewed.notes
        .filter((note) => note.direction === "sent")
        .map((note) => [note.receiver, note.messageNumber]),
    ).toStrictEqual([
      [receiver.owner, 0],
      [receiver.owner, 1],
    ]);
  });

  it("shows the payments that the Bag received on the channels it knew at the export", async () => {
    const { receiver, leaves } = await twoPayments();
    const viewKey = exportViewKey(receiver, await scanOnce(receiver, leaves.slice(0, 3)));

    const viewed = await viewOnce(viewKey, leaves);

    expect(summary(viewed.notes)).toStrictEqual([
      [1, "received", 30_000n, "unspent"],
      [3, "received", 20_000n, "unknown"],
    ]);
  });

  it("does not show a payment from a Bag that opened its channel after the export", async () => {
    const { receiver, leaves } = await twoPayments();
    const viewKey = exportViewKey(receiver, await scanOnce(receiver, []));

    const viewed = await viewOnce(viewKey, leaves);

    expect(viewed.notes).toStrictEqual([]);
    expect((await scanOnce(receiver, leaves)).notes).toHaveLength(2);
  });

  it("finds the first payment of a channel that was still pending at the export", async () => {
    const [sender, receiver] = [bag(0x41), bag(0x42)];
    const shield = shieldLeaf(sender, 1, 100_000n);
    const shielded = await scanOnce(sender, [shield]);
    const first = send(sender, shielded, receiver, payment(30_000n, 0x0c), payment(68_000n, 0x0d));
    const viewKey = exportViewKey(sender, first.state);

    const viewed = await viewOnce(viewKey, [shield, ...first.leaves]);

    expect(summary(viewed.notes)).toStrictEqual([
      [0, "received", 100_000n, "unspent"],
      [1, "sent", 30_000n, "unknown"],
      [2, "received", 68_000n, "unknown"],
    ]);
    expect(viewed.channels.outbound.map((channel) => channel.status)).toStrictEqual(["open"]);
  });

  it("gives the same view from its earlier state as from no state", async () => {
    const { sender, leaves, senderState } = await twoPayments();
    const viewKey = exportViewKey(sender, await scanOnce(sender, leaves, {}, senderState));
    const before = await viewOnce(viewKey, leaves.slice(0, 2));

    const after = await viewOnce(viewKey, leaves, {}, before);

    expect(after).toStrictEqual(await viewOnce(viewKey, leaves));
  });

  it("keeps the state it gets", async () => {
    const mine = bag(0x03);
    const leaves = [shieldLeaf(mine, 1, 10n), shieldLeaf(mine, 2, 10n)];
    const viewKey = exportViewKey(mine, await scanOnce(mine, leaves.slice(0, 1)));
    const before = await viewOnce(viewKey, leaves.slice(0, 1));
    const copy = structuredClone(before);

    await viewOnce(viewKey, leaves, {}, before);

    expect(before).toStrictEqual(copy);
  });

  it("refuses a string that is not a View key", async () => {
    const { indexer } = indexerOf([]);
    const { client } = clientWith({ recentRoots: [rootOf([])] }, indexer);

    const error = await rejectionOf(() => scanViewKey(client, { viewKey: "gbview1.AA+" }));

    expect(error).toMatchObject({ _tag: "InvalidViewKeyError", reason: "format" });
  });

  it("refuses a View key of another chain", async () => {
    const mine = bag(0x03);
    const viewKey = exportViewKey(mine, await scanOnce(mine, []));
    const client = createGhostClient({
      chain: { ...xLayer, contracts: chainWithPool.contracts },
      transport: custom({ request: () => Promise.reject(new Error("no RPC")) }),
      indexer: indexerOf([]).indexer,
    });

    const error = await rejectionOf(() => scanViewKey(client, { viewKey }));

    expect(error).toMatchObject({ _tag: "ViewKeyMismatchError", field: "chainId" });
  });

  it("refuses the state of another View key", async () => {
    const other = bag(0x7f);
    const otherState = await viewOnce(exportViewKey(other, await scanOnce(other, [])), []);
    const mine = bag(0x03);

    const viewKey = exportViewKey(mine, await scanOnce(mine, []));

    const error = await rejectionOf(() => viewOnce(viewKey, [], {}, otherState));

    expect(error).toMatchObject({ _tag: "BagStateMismatchError", field: "owner" });
  });
});
