import { openTagged } from "@orbinum/crypto";
import { hexToBytes } from "viem";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import { prepareSend, prepareShield, scanBag } from "../src/actions/index.ts";
import { openBag } from "../src/index.ts";
import type { Bag, BagState } from "../src/index.ts";
import {
  fakePool,
  loadTestCrypto,
  rejectionOf,
  shieldLeaf,
  testClient,
  TOKEN,
} from "./fake-network.ts";
import type { FakePool } from "./fake-network.ts";

let bag: Bag;

beforeAll(async () => {
  await loadTestCrypto();
  bag = openBag(new Uint8Array(32).fill(0x2a));
});

const scanned = (pool: FakePool): Promise<BagState> => scanBag(testClient(pool), { bag });

const opensAt = (memo: `0x${string}`, messageNumber: number): boolean =>
  openTagged(bag.selfChannel, messageNumber, hexToBytes(memo)) !== undefined;

describe("the self-channel message numbers of queued shields", () => {
  it("skips a number that a queued Shield of the Bag uses, and returns the new state", async () => {
    const pool = fakePool([]);
    pool.queueShield(shieldLeaf(bag, 1, 50_000n).memo);
    const state = await scanned(pool);

    const plan = await prepareShield(testClient(pool), {
      bag,
      state,
      token: TOKEN,
      amount: 100_000n,
    });

    expect(opensAt(plan.memo, 2)).toBe(true);
    expect(plan.state.channels.self.nextMessage).toBe(3);
    expect(plan.state.shieldMemos).toStrictEqual({ next: 2n, selfTags: [] });
    expect(state.shieldMemos).toBeUndefined();
  });

  it("reads only the shields after the cursor of the state", async () => {
    const pool = fakePool([]);
    pool.queueShield(shieldLeaf(bag, 1, 50_000n).memo);
    const first = await prepareShield(testClient(pool), {
      bag,
      state: await scanned(pool),
      token: TOKEN,
      amount: 100_000n,
    });
    pool.queueShield(first.memo);

    const second = await prepareShield(testClient(pool), {
      bag,
      state: first.state,
      token: TOKEN,
      amount: 100_000n,
    });

    expect(pool.shieldMemoReads()).toStrictEqual(["1", "2"]);
    expect(opensAt(second.memo, 3)).toBe(true);
    expect(second.state.shieldMemos).toStrictEqual({ next: 3n, selfTags: [] });
  });

  it("keeps the tag of a queued Shield that is ahead of the next message number", async () => {
    const pool = fakePool([]);
    const ahead = shieldLeaf(bag, 2, 50_000n).memo;
    pool.queueShield(ahead);

    const plan = await prepareShield(testClient(pool), {
      bag,
      state: await scanned(pool),
      token: TOKEN,
      amount: 100_000n,
    });
    const next = await prepareShield(testClient(pool), {
      bag,
      state: plan.state,
      token: TOKEN,
      amount: 100_000n,
    });

    expect(opensAt(plan.memo, 1)).toBe(true);
    expect(plan.state.shieldMemos?.selfTags).toStrictEqual([`0x${ahead.slice(4, 36)}`]);
    expect(opensAt(next.memo, 3)).toBe(true);
  });

  it("gives the change of a send a number that no queued Shield uses", async () => {
    const pool = fakePool([shieldLeaf(bag, 1, 900_000n)]);
    const state = await scanned(pool);
    pool.queueShield(shieldLeaf(bag, 2, 50_000n).memo);

    const plan = await prepareSend(testClient(pool), {
      bag,
      state,
      to: bag.ghostAddress,
      token: TOKEN,
      amount: 100_000n,
    });

    expect(plan.state.shieldMemos).toStrictEqual({ next: 2n, selfTags: [] });
    expect(plan.state.channels.self.nextMessage).toBeGreaterThan(3);
  });

  it("rejects with ServiceNotConfiguredError when the client has no indexer", async () => {
    const pool = fakePool([]);
    const state = await scanned(pool);
    const { indexer: _, ...client } = testClient(pool);

    const error = await rejectionOf(() =>
      prepareShield(
        { ...client, indexer: undefined },
        { bag, state, token: TOKEN, amount: 100_000n },
      ),
    );

    expect(error).toMatchObject({ _tag: "ServiceNotConfiguredError", service: "indexer" });
  });
});
