import { encodeAbiParameters, encodeEventTopics, getAddress, numberToHex } from "viem";
import type { Hex } from "viem";
import { describe, expect, it } from "vite-plus/test";
import { getAppEarnings } from "../src/actions/index.ts";
import { xLayerTestnet } from "../src/chains/index.ts";
import type { GhostChain } from "../src/chains/index.ts";
import { ghostPoolAbi } from "../src/contracts/ghost-pool-abi.ts";
import { createGhostClient, custom, isGhostBagsError } from "../src/index.ts";
import type { GhostBagsError } from "../src/index.ts";

const POOL: Hex = "0x00000000000000000000000000000000000000b0";
const USDG: Hex = "0x00000000000000000000000000000000000000a1";
const USDT: Hex = "0x00000000000000000000000000000000000000a2";
const RECIPIENT: Hex = "0x00000000000000000000000000000000000fee01";
const NEW_RECIPIENT: Hex = "0x00000000000000000000000000000000000fee02";
const POOL_CREATED = 1000;
const LATEST = 1250n;

const chainWithPool = (pool: Hex | undefined): GhostChain => ({
  ...xLayerTestnet,
  contracts:
    pool === undefined
      ? { multicall3: xLayerTestnet.contracts.multicall3 }
      : {
          multicall3: xLayerTestnet.contracts.multicall3,
          ghostPool: { address: pool, blockCreated: POOL_CREATED },
        },
});

type FeeLog = {
  readonly appId: bigint;
  readonly token: Hex;
  readonly feeRecipient: Hex;
  readonly amount: bigint;
  readonly blockNumber: bigint;
};

type LogFilter = {
  readonly fromBlock: Hex;
  readonly toBlock: Hex;
  readonly topics: ReadonlyArray<Hex | null>;
};

const isLogFilter = (value: unknown): value is LogFilter =>
  typeof value === "object" &&
  value !== null &&
  "fromBlock" in value &&
  typeof value.fromBlock === "string" &&
  "toBlock" in value &&
  typeof value.toBlock === "string" &&
  "topics" in value &&
  Array.isArray(value.topics);

type RpcLog = ReturnType<typeof rpcLog>;

const rpcLog = (log: FeeLog, index: number) => ({
  address: POOL,
  blockHash: `0x${"11".repeat(32)}`,
  blockNumber: numberToHex(log.blockNumber),
  data: encodeAbiParameters(
    [{ type: "address" }, { type: "uint256" }],
    [log.feeRecipient, log.amount],
  ),
  logIndex: numberToHex(index),
  removed: false,
  topics: encodeEventTopics({
    abi: ghostPoolAbi,
    eventName: "AppFeePaid",
    args: { appId: log.appId, token: log.token },
  }),
  transactionHash: `0x${"22".repeat(32)}`,
  transactionIndex: "0x0",
});

const appTopic = (appId: bigint): Hex => numberToHex(appId, { size: 32 });

const fakeChain = (logs: ReadonlyArray<FeeLog>) => {
  const filters: Array<LogFilter> = [];
  const request = ({
    method,
    params,
  }: {
    readonly method: string;
    readonly params?: ReadonlyArray<unknown>;
  }): Promise<string | ReadonlyArray<RpcLog>> => {
    if (method === "eth_blockNumber") {
      return Promise.resolve(numberToHex(LATEST));
    }
    const [filter] = params ?? [];
    if (method !== "eth_getLogs" || !isLogFilter(filter)) {
      return Promise.reject(new Error(`unexpected ${method}`));
    }
    filters.push(filter);
    const [, topicAppId] = filter.topics;
    const matches = (log: FeeLog): boolean =>
      log.blockNumber >= BigInt(filter.fromBlock) &&
      log.blockNumber <= BigInt(filter.toBlock) &&
      (topicAppId === null || topicAppId === undefined || topicAppId === appTopic(log.appId));
    return Promise.resolve(
      logs.flatMap((log, index) => (matches(log) ? [rpcLog(log, index)] : [])),
    );
  };
  return {
    filters,
    client: createGhostClient({ chain: chainWithPool(POOL), transport: custom({ request }) }),
  };
};

const rejectionOf = <Value>(run: () => Promise<Value>): Promise<GhostBagsError> =>
  run().then(
    () => expect.fail("the action should reject"),
    (error: unknown) =>
      isGhostBagsError(error) ? error : expect.fail(`not a Ghost Bags error: ${String(error)}`),
  );

const LOGS: ReadonlyArray<FeeLog> = [
  { appId: 1n, token: USDG, feeRecipient: RECIPIENT, amount: 100n, blockNumber: 1001n },
  { appId: 1n, token: USDT, feeRecipient: RECIPIENT, amount: 40n, blockNumber: 1099n },
  { appId: 2n, token: USDG, feeRecipient: RECIPIENT, amount: 9000n, blockNumber: 1100n },
  { appId: 1n, token: USDG, feeRecipient: NEW_RECIPIENT, amount: 250n, blockNumber: 1250n },
];

describe("getAppEarnings", () => {
  it("adds the App fees of one App for each token, from every fee recipient", async () => {
    const { client } = fakeChain(LOGS);

    const earnings = await getAppEarnings(client, { appId: 1 });

    expect(earnings).toStrictEqual({
      appId: 1,
      fromBlock: 1000n,
      toBlock: 1250n,
      earnings: [
        { token: getAddress(USDG), amount: 350n },
        { token: getAddress(USDT), amount: 40n },
      ],
    });
  });

  it("asks the chain only for the fee events of the App, in ranges of 100 blocks", async () => {
    const { client, filters } = fakeChain(LOGS);

    await getAppEarnings(client, { appId: 1 });

    expect(filters.map((filter) => [filter.fromBlock, filter.toBlock])).toStrictEqual([
      ["0x3e8", "0x44b"],
      ["0x44c", "0x4af"],
      ["0x4b0", "0x4e2"],
    ]);
    expect(filters.every((filter) => filter.topics[1] === appTopic(1n))).toBe(true);
  });

  it("reads only the blocks that the caller names", async () => {
    const { client } = fakeChain(LOGS);

    const earnings = await getAppEarnings(client, {
      appId: 1,
      fromBlock: 1050n,
      toBlock: 1200n,
    });

    expect(earnings).toStrictEqual({
      appId: 1,
      fromBlock: 1050n,
      toBlock: 1200n,
      earnings: [{ token: getAddress(USDT), amount: 40n }],
    });
  });

  it("reads only the new blocks when the next read starts after the last toBlock", async () => {
    const { client: first } = fakeChain(LOGS.slice(0, 2));
    const earlier = await getAppEarnings(first, { appId: 1, toBlock: 1200n });
    const { client, filters } = fakeChain(LOGS);

    const later = await getAppEarnings(client, { appId: 1, fromBlock: earlier.toBlock + 1n });

    expect(filters.map((filter) => [filter.fromBlock, filter.toBlock])).toStrictEqual([
      ["0x4b1", "0x4e2"],
    ]);
    expect(later.earnings).toStrictEqual([{ token: getAddress(USDG), amount: 250n }]);
  });

  it("is empty for an App that earned nothing", async () => {
    const { client } = fakeChain(LOGS);

    expect((await getAppEarnings(client, { appId: 3 })).earnings).toStrictEqual([]);
  });

  it("rejects on a chain with no GhostPool", async () => {
    const client = createGhostClient({
      chain: chainWithPool(undefined),
      transport: custom({ request: () => Promise.reject(new Error("no call expected")) }),
    });

    const error = await rejectionOf(() => getAppEarnings(client, { appId: 1 }));

    expect(error).toMatchObject({ _tag: "ContractNotDeployedError", contract: "ghostPool" });
  });

  it("turns an RPC failure into an RpcRequestError", async () => {
    const client = createGhostClient({
      chain: chainWithPool(POOL),
      transport: custom({ request: () => Promise.reject(new Error("down")) }),
    });

    const error = await rejectionOf(() => getAppEarnings(client, { appId: 1 }));

    expect(error._tag).toBe("RpcRequestError");
  });
});
