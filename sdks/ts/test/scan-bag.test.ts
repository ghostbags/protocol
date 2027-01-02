import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { sealTaggedMemo } from "@ghostbags/crypto";
import { noteCommitment, nullifier } from "@orbinum/crypto";
import { hexToBytes } from "viem";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import { scanBag } from "../src/actions/index.ts";
import { addNotes } from "../src/scan/add-notes.ts";
import {
  bagBalance,
  bagSeedToMnemonic,
  fallback,
  http,
  loadCrypto,
  mnemonicToBagSeed,
  openBag,
} from "../src/index.ts";
import type { Fetch } from "../src/index.ts";
import {
  TOKEN_A,
  TOKEN_B,
  INDEXER,
  TX_HASH,
  BLINDING,
  bag,
  shieldLeaf,
  rootOf,
  clientWith,
  wireNote,
  indexerOf,
  rejectionOf,
  scanOnce,
  payment,
  leafAt,
  send,
  twoPayments,
} from "./fake-scan.ts";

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

  it("rejects the scan when the Pool does not answer the spent status", async () => {
    const mine = bag(0x03);
    const leaves = [shieldLeaf(mine, 1, 10n)];

    const error = await rejectionOf(() => scanOnce(mine, leaves, { spentReadFails: true }));

    expect(error).toMatchObject({ _tag: "RpcRequestError" });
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

describe("scanBag finds payments", () => {
  it("finds a first payment in a handshake and the next payment in a tagged memo of its channel", async () => {
    const { receiver, leaves } = await twoPayments();

    const state = await scanOnce(receiver, leaves);
    const [inbound] = state.channels.inbound;

    expect(hexToBytes(leafAt(leaves, 1).memo)).toHaveLength(1317);
    expect(hexToBytes(leafAt(leaves, 3).memo)).toHaveLength(101);
    expect(
      state.notes.map((note) => [note.leafIndex, note.value, note.messageNumber]),
    ).toStrictEqual([
      [1, 30_000n, 0],
      [3, 20_000n, 1],
    ]);
    expect(state.notes.every((note) => note.channel === inbound?.channel)).toBe(true);
    expect(state.channels.inbound).toStrictEqual([
      { channel: inbound?.channel, nextMessage: 2, openedAt: 1 },
    ]);
    expect(bagBalance(state, TOKEN_A)).toBe(50_000n);
  });

  it("gives the sender its change notes and the open channel to the receiver", async () => {
    const { sender, receiver, leaves, senderState } = await twoPayments();

    const state = await scanOnce(sender, leaves, {}, senderState);

    expect(state.notes.map((note) => [note.leafIndex, note.value, note.channel])).toStrictEqual([
      [0, 100_000n, "self"],
      [2, 68_000n, "self"],
      [4, 46_000n, "self"],
    ]);
    expect(state.channels.outbound).toStrictEqual([
      {
        status: "open",
        receiver: receiver.owner,
        channel: senderState.channels.outbound[0]?.channel,
        outgoingIndex: 0,
        nextMessage: 2,
        openedAt: 1,
      },
    ]);
    expect(state.channels.self.nextMessage).toBe(4);
  });

  it("keeps the message counter of an open channel when a copy of its handshake comes later", async () => {
    const { sender, leaves, senderState } = await twoPayments();
    const copy = { ...leafAt(leaves, 1), commitment: shieldLeaf(bag(0x43), 1, 1n).commitment };

    const state = await scanOnce(sender, [...leaves, copy], {}, senderState);

    expect(state.channels.outbound).toHaveLength(1);
    expect(state.channels.outbound[0]).toMatchObject({ nextMessage: 2, openedAt: 1 });
  });

  it("marks the channel open only when the scan finds its handshake", async () => {
    const [sender, receiver] = [bag(0x41), bag(0x42)];
    const shield = shieldLeaf(sender, 1, 100_000n);
    const shielded = await scanOnce(sender, [shield]);
    const first = send(sender, shielded, receiver, payment(30_000n, 0x0c), payment(68_000n, 0x0d));

    const notLanded = await scanOnce(sender, [shield], {}, first.state);
    const landed = await scanOnce(sender, [shield, ...first.leaves], {}, first.state);

    expect(notLanded.channels.outbound.map((channel) => channel.status)).toStrictEqual(["pending"]);
    expect(landed.channels.outbound.map((channel) => channel.status)).toStrictEqual(["open"]);
  });

  it("gives a sender restored from the 24 words its channels, so the next payment is tagged", async () => {
    const { sender, receiver, leaves, senderState } = await twoPayments();

    const restored = await scanOnce(sender, leaves);
    const next = send(sender, restored, receiver, payment(1n, 0x10), payment(45_999n, 0x11));

    expect(restored.channels).toStrictEqual(
      (await scanOnce(sender, leaves, {}, senderState)).channels,
    );
    expect(restored.channels.nextOutgoingIndex).toBe(1);
    expect(hexToBytes(next.leaves[0].memo)).toHaveLength(101);
    expect(
      (await scanOnce(receiver, [...leaves, ...next.leaves])).notes.map((note) => note.value),
    ).toStrictEqual([30_000n, 20_000n, 1n]);
  });

  it("finds the tagged payment with the channel of its state from an earlier scan", async () => {
    const { receiver, leaves } = await twoPayments();
    const before = await scanOnce(receiver, leaves.slice(0, 3));

    const after = await scanOnce(receiver, leaves, {}, before);

    expect(before.notes.map((note) => note.value)).toStrictEqual([30_000n]);
    expect(after).toStrictEqual(await scanOnce(receiver, leaves));
  });

  it("shows nothing to another Bag", async () => {
    const { leaves } = await twoPayments();

    const state = await scanOnce(bag(0x43), leaves);

    expect(state.notes).toStrictEqual([]);
    expect(state.channels.inbound).toStrictEqual([]);
    expect(state.channels.outbound).toStrictEqual([]);
  });

  it("drops a handshake whose note does not match the leaf and does not open its channel", async () => {
    const [sender, receiver] = [bag(0x41), bag(0x42)];
    const shield = shieldLeaf(sender, 1, 100_000n);
    const shielded = await scanOnce(sender, [shield]);
    const first = send(sender, shielded, receiver, payment(30_000n, 0x0c), payment(68_000n, 0x0d));
    const fake = { ...first.leaves[0], commitment: shieldLeaf(bag(0x43), 1, 1n).commitment };
    const channel = first.state.channels.outbound[0]?.channel.slice(2) ?? expect.fail("no channel");
    const tagged = {
      commitment: noteCommitment("5", 1, receiver.owner, payment(5n, 0x12).blinding),
      memo: sealTaggedMemo({ channel, messageNumber: 1, note: payment(5n, 0x12) }).unwrap(),
    };

    const state = await scanOnce(receiver, [shield, fake, first.leaves[1], tagged]);

    expect(state.notes).toStrictEqual([]);
    expect(state.channels.inbound).toStrictEqual([]);
    expect(bagBalance(state, TOKEN_A)).toBe(0n);
  });

  it("drops a tagged payment memo with a fake note, but counts its message number", async () => {
    const { receiver, leaves } = await twoPayments();
    const fake = { ...leafAt(leaves, 3), commitment: shieldLeaf(bag(0x43), 1, 1n).commitment };

    const state = await scanOnce(receiver, [...leaves.slice(0, 3), fake]);

    expect(state.notes.map((note) => note.value)).toStrictEqual([30_000n]);
    expect(bagBalance(state, TOKEN_A)).toBe(30_000n);
    expect(state.channels.inbound[0]?.nextMessage).toBe(2);
  });
});

describe("addNotes with keys that cannot open handshakes", () => {
  it("finds tagged payments in the channels of the state, but no new handshake", async () => {
    const { receiver, leaves } = await twoPayments();
    const full = await scanOnce(receiver, leaves);
    const start = await scanOnce(receiver, []);
    const wire = leaves.map((leaf, at) => ({
      leafIndex: at,
      commitment: `0x${leaf.commitment}` as const,
      memo: leaf.memo,
      blockNumber: BigInt(100 + at),
      transactionHash: TX_HASH,
    }));
    const keys = {
      owner: receiver.owner,
      selfChannel: receiver.selfChannel,
    };

    const withChannels = addNotes(
      {
        ...start,
        channels: {
          ...start.channels,
          inbound: full.channels.inbound.map((inbound) => ({ ...inbound, nextMessage: 1 })),
        },
      },
      wire,
      keys,
    ).unwrap();
    const withoutChannels = addNotes(start, wire, keys).unwrap();

    expect(withChannels.found.map((note) => note.value)).toStrictEqual([20_000n]);
    expect(withChannels.channels.inbound).toStrictEqual(full.channels.inbound);
    expect(withoutChannels.found).toStrictEqual([]);
  });
});
