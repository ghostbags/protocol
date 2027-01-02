import { setTimeout as sleep } from "node:timers/promises";
import { Result } from "better-result";
import type { Hex } from "viem";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { ResultNotLandedError, runRelayer, SendRevertedError } from "../src/index.ts";
import type { PendingResult, RelayerSettings, RunningRelayer, SendResult } from "../src/index.ts";
import { committed, startCommittee, stopAll, stopped } from "./committee-nodes.ts";
import { fakePool } from "./fake-pool.ts";
import { TEST_POOL } from "./result-fields.ts";

const relayers: Array<RunningRelayer> = [];

afterEach(async () => {
  await Promise.all(relayers.splice(0).map((relayer) => relayer.close()));
  await stopAll();
});

const urlOf = (port: number): string => `http://127.0.0.1:${port}`;

const TX_HASH: Hex = `0x${"cd".repeat(32)}`;

type FakeChain = {
  readonly sent: () => ReadonlyArray<PendingResult>;
  readonly send: SendResult;
};

const fakeChain = (fails = 0): FakeChain => {
  const sent: Array<PendingResult> = [];
  let failures = fails;
  return {
    sent: () => sent,
    send: (result) => {
      sent.push(result);
      if (failures > 0) {
        failures -= 1;
        return Promise.resolve(
          Result.err(
            new SendRevertedError({
              nonce: result.fields.nonce,
              txHash: TX_HASH,
              message: "The test chain reverts this send.",
            }),
          ),
        );
      }
      return Promise.resolve(Result.ok({ txHash: TX_HASH }));
    },
  };
};

const settings = (
  feedUrls: readonly [string, string],
  overrides: Partial<RelayerSettings> = {},
): RelayerSettings => ({
  address: "0x00000000000000000000000000000000000000bb",
  feedUrls,
  pool: TEST_POOL,
  retryMs: 50,
  http: { hostname: "127.0.0.1", port: 0 },
  ...overrides,
});

const relay = async (
  feedUrls: readonly [string, string],
  chain: FakeChain,
  overrides: Partial<RelayerSettings> = {},
): Promise<RunningRelayer> => {
  const started = await runRelayer(settings(feedUrls, overrides), chain.send);
  if (started.isErr()) {
    return expect.fail(started.error.message);
  }
  relayers.push(started.value);
  return started.value;
};

const WAIT_STEP_MS = 10;
const WAIT_LIMIT_MS = 5000;

const eventually = async (check: () => boolean, what: string): Promise<void> => {
  for (let waited = 0; waited < WAIT_LIMIT_MS; waited += WAIT_STEP_MS) {
    if (check()) {
      return;
    }
    await sleep(WAIT_STEP_MS);
  }
  expect.fail(`Timed out: ${what}`);
};

const connected = (relayer: RunningRelayer, count: number): Promise<void> =>
  eventually(
    () => relayer.status().feeds.filter((feed) => feed.connected).length === count,
    `${count} feeds connected`,
  );

const nonces = (chain: FakeChain): ReadonlyArray<bigint> =>
  chain.sent().map((result) => result.fields.nonce);

describe("the relayer", () => {
  it("sends each result from the feeds at once", async () => {
    const { leader, nodes } = await startCommittee();
    const chain = fakeChain();
    const relayer = await relay([urlOf(leader.port), urlOf(nodes[2]?.port ?? 0)], chain);
    await connected(relayer, 2);
    const result = await committed(leader, "shield-1");
    await eventually(() => chain.sent().length === 1, "1 send");
    expect(chain.sent()[0]?.digest).toBe(result.digest);
    expect(chain.sent()[0]?.signatures.map((signed) => signed.nodeId)).toEqual([1, 2, 3]);
    await eventually(() => relayer.status().lastLandedNonce === 0n, "nonce 0 landed");
  });

  it.each([0, 1] as const)("still gets results when feed %i is down", async (down) => {
    const { leader, nodes } = await startCommittee();
    const chain = fakeChain();
    const live = urlOf(nodes[2]?.port ?? 0);
    const dead = await stopped();
    const relayer = await relay(down === 0 ? [dead, live] : [live, dead], chain);
    await connected(relayer, 1);
    await committed(leader, "shield-1");
    await committed(leader, "shield-2");
    await eventually(() => chain.sent().length === 2, "2 sends");
    expect(nonces(chain)).toEqual([0n, 1n]);
    expect(relayer.status().feeds.map((feed) => feed.connected)).toEqual(
      down === 0 ? [false, true] : [true, false],
    );
  });

  it("still gets results when a feed stops after the relayer connects", async () => {
    const { leader, nodes } = await startCommittee();
    const chain = fakeChain();
    const relayer = await relay([urlOf(nodes[2]?.port ?? 0), urlOf(nodes[3]?.port ?? 0)], chain);
    await connected(relayer, 2);
    await nodes[2]?.close();
    await connected(relayer, 1);
    await committed(leader, "shield-1");
    await eventually(() => chain.sent().length === 1, "1 send");
    expect(nonces(chain)).toEqual([0n]);
  });

  it("does not send a second copy of a result after the first one lands", async () => {
    const { leader, nodes } = await startCommittee();
    const chain = fakeChain();
    const relayer = await relay([urlOf(leader.port), urlOf(nodes[3]?.port ?? 0)], chain);
    await connected(relayer, 2);
    await committed(leader, "shield-1");
    await committed(leader, "shield-2");
    await eventually(() => relayer.status().lastLandedNonce === 1n, "nonce 1 landed");
    await sleep(200);
    expect(nonces(chain)).toEqual([0n, 1n]);
    expect(relayer.status().sent).toBe(2);
  });

  it("does not send a result again when the Leader hands it over again", async () => {
    let landings = 0;
    const pool = fakePool();
    const { leader, nodes } = await startCommittee({
      pool,
      land: (result) => {
        landings += 1;
        if (landings === 1) {
          return Promise.resolve(
            Result.err(new ResultNotLandedError({ nonce: 0n, message: "Not yet on chain." })),
          );
        }
        pool.land(result);
        return Promise.resolve(Result.ok());
      },
    });
    const chain = fakeChain();
    const relayer = await relay([urlOf(leader.port), urlOf(nodes[2]?.port ?? 0)], chain);
    await connected(relayer, 2);
    const first = await leader.submit({ kind: "commitShields", input: { value: "shield-1" } });
    expect(first.isErr()).toBe(true);
    await eventually(() => relayer.status().lastLandedNonce === 0n, "nonce 0 landed");
    await committed(leader, "shield-2");
    await eventually(() => relayer.status().lastLandedNonce === 1n, "nonce 1 landed");
    expect(nonces(chain)).toEqual([0n, 1n]);
  });

  it("sends a result again when the first send fails", async () => {
    const { leader, nodes } = await startCommittee({
      land: () =>
        Promise.resolve(
          Result.err(new ResultNotLandedError({ nonce: 0n, message: "Not yet on chain." })),
        ),
    });
    const chain = fakeChain(1);
    const relayer = await relay([urlOf(leader.port), urlOf(nodes[2]?.port ?? 0)], chain);
    await connected(relayer, 2);
    await leader.submit({ kind: "commitShields", input: { value: "shield-1" } });
    await eventually(() => chain.sent().length >= 1, "the first send");
    await leader.submit({ kind: "commitShields", input: { value: "shield-2" } });
    await eventually(() => relayer.status().lastLandedNonce === 0n, "nonce 0 landed");
    expect(nonces(chain)).toEqual([0n, 0n]);
  });

  it("sends a failed result again after the retry time, with no new copy from a feed", async () => {
    const { leader, nodes } = await startCommittee({
      land: () =>
        Promise.resolve(
          Result.err(new ResultNotLandedError({ nonce: 0n, message: "Not yet on chain." })),
        ),
    });
    const chain = fakeChain(2);
    const relayer = await relay([urlOf(leader.port), urlOf(nodes[2]?.port ?? 0)], chain);
    await connected(relayer, 2);
    await leader.submit({ kind: "commitShields", input: { value: "shield-1" } });
    await eventually(() => relayer.status().lastLandedNonce === 0n, "nonce 0 landed");
    expect(nonces(chain)).toEqual([0n, 0n, 0n]);
    await sleep(200);
    expect(nonces(chain)).toEqual([0n, 0n, 0n]);
  });

  it("does not send a result for another pool", async () => {
    const { leader, nodes } = await startCommittee();
    const chain = fakeChain();
    const relayer = await relay([urlOf(leader.port), urlOf(nodes[2]?.port ?? 0)], chain, {
      pool: "0x00000000000000000000000000000000000000cc",
    });
    await connected(relayer, 2);
    await committed(leader, "shield-1");
    await sleep(200);
    expect(chain.sent()).toEqual([]);
  });

  it("reports its address, its feeds and the last landed nonce on the health route", async () => {
    const { leader } = await startCommittee();
    const chain = fakeChain();
    const relayer = await relay([urlOf(leader.port), await stopped()], chain);
    await connected(relayer, 1);
    await committed(leader, "shield-1");
    await eventually(() => relayer.status().lastLandedNonce === 0n, "nonce 0 landed");
    const response = await fetch(`${urlOf(relayer.port)}/health`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      service: "relayer",
      status: "ok",
      address: "0x00000000000000000000000000000000000000bb",
      feeds: [{ connected: true }, { connected: false }],
      sent: 1,
      lastLandedNonce: "0",
    });
  });
});
