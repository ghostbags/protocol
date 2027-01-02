import { setTimeout as sleep } from "node:timers/promises";
import { Result } from "better-result";
import { describe, expect, it } from "vite-plus/test";
import { ChainReadError, followLogs } from "../src/index.ts";
import type { BlockRange } from "../src/index.ts";

const readError = new ChainReadError({ message: "down", cause: undefined });

type FakeChain = {
  readonly setHead: (head: bigint) => void;
  readonly failHeads: (count: number) => void;
  readonly failReads: (count: number) => void;
  readonly readCount: () => number;
  readonly head: () => Promise<Result<bigint, ChainReadError>>;
  readonly read: (range: BlockRange) => Promise<Result<ReadonlyArray<bigint>, ChainReadError>>;
};

const fakeChain = (startHead: bigint): FakeChain => {
  let head = startHead;
  let headFailures = 0;
  let readFailures = 0;
  let reads = 0;
  return {
    setHead: (next) => {
      head = next;
    },
    failHeads: (count) => {
      headFailures = count;
    },
    failReads: (count) => {
      readFailures = count;
    },
    readCount: () => reads,
    head: async () => {
      if (headFailures > 0) {
        headFailures -= 1;
        return Result.err(readError);
      }
      return Result.ok(head);
    },
    read: async (range) => {
      if (readFailures > 0) {
        readFailures -= 1;
        return Result.err(readError);
      }
      reads += 1;
      return Result.ok([range.to]);
    },
  };
};

const follow = (chain: FakeChain, fromBlock: bigint, maxBlocks: number) => {
  const applied: Array<BlockRange> = [];
  const errors: Array<string> = [];
  const follower = followLogs({
    fromBlock,
    maxBlocks,
    intervalMs: 1,
    head: chain.head,
    read: chain.read,
    apply: (logs, range) => {
      expect(logs).toStrictEqual([range.to]);
      applied.push(range);
    },
    onError: (error) => errors.push(error._tag),
  });
  return { follower, applied, errors };
};

const until = async (check: () => boolean): Promise<void> => {
  for (let attempt = 0; attempt < 500 && !check(); attempt++) {
    await sleep(2);
  }
  expect(check()).toBe(true);
};

describe("followLogs", () => {
  it("reads from the first block to the head in ranges of at most maxBlocks", async () => {
    const chain = fakeChain(254n);
    const { follower, applied } = follow(chain, 10n, 100);

    await until(() => follower.lastBlock() === 254n);
    await follower.stop();

    expect(applied).toStrictEqual([
      { from: 10n, to: 109n },
      { from: 110n, to: 209n },
      { from: 210n, to: 254n },
    ]);
  });

  it("reads the new blocks when the head moves", async () => {
    const chain = fakeChain(12n);
    const { follower, applied } = follow(chain, 10n, 100);
    await until(() => follower.lastBlock() === 12n);

    chain.setHead(15n);
    await until(() => follower.lastBlock() === 15n);
    await follower.stop();

    expect(applied).toStrictEqual([
      { from: 10n, to: 12n },
      { from: 13n, to: 15n },
    ]);
  });

  it("has no last block before the first block is read", async () => {
    const chain = fakeChain(5n);
    const { follower, applied } = follow(chain, 10n, 100);
    await sleep(20);
    await follower.stop();

    expect(follower.lastBlock()).toBeUndefined();
    expect(applied).toStrictEqual([]);
  });

  it("reports a failed read and reads the same range again", async () => {
    const chain = fakeChain(20n);
    chain.failHeads(1);
    chain.failReads(2);
    const { follower, applied, errors } = follow(chain, 10n, 100);

    await until(() => follower.lastBlock() === 20n);
    await follower.stop();

    expect(errors).toStrictEqual(["ChainReadError", "ChainReadError", "ChainReadError"]);
    expect(applied).toStrictEqual([{ from: 10n, to: 20n }]);
  });

  it("reads nothing after stop", async () => {
    const chain = fakeChain(10n);
    const { follower } = follow(chain, 10n, 100);
    await until(() => follower.lastBlock() === 10n);
    await follower.stop();
    const reads = chain.readCount();

    chain.setHead(50n);
    await sleep(20);

    expect(chain.readCount()).toBe(reads);
  });
});
