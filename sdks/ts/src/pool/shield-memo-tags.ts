import { Result } from "better-result";
import type { Hex } from "viem";
import type { ChainContract } from "../chains/types.ts";
import type { GhostClientData } from "../client/create-ghost-client.ts";
import { toPublicClient } from "../client/viem-clients.ts";
import { ghostPoolAbi } from "../contracts/ghost-pool-abi.ts";
import { toChainError } from "../errors/to-chain-error.ts";
import type { ChainError } from "../errors/to-chain-error.ts";

export const LOG_BLOCK_RANGE = 100n;
const PARALLEL_RANGES = 10;
const TAG_START = 4;
const TAG_END = 36;

type BlockRange = { readonly fromBlock: bigint; readonly toBlock: bigint };

const blockRanges = (fromBlock: bigint, toBlock: bigint): ReadonlyArray<BlockRange> =>
  Array.from(
    { length: Number((toBlock - fromBlock) / LOG_BLOCK_RANGE) + 1 },
    (_, at): BlockRange => {
      const start = fromBlock + BigInt(at) * LOG_BLOCK_RANGE;
      const end = start + LOG_BLOCK_RANGE - 1n;
      return { fromBlock: start, toBlock: end < toBlock ? end : toBlock };
    },
  );

const memoTag = (memo: Hex): Hex => `0x${memo.slice(TAG_START, TAG_END)}`;

type ReadRange = (range: BlockRange) => Promise<ReadonlyArray<Hex>>;

const rangeReader =
  (client: GhostClientData, pool: ChainContract): ReadRange =>
  async (range) =>
    (
      await toPublicClient(client).getContractEvents({
        address: pool.address,
        abi: ghostPoolAbi,
        eventName: "ShieldQueued",
        ...range,
      })
    ).flatMap((log) => (log.args.memo === undefined ? [] : [memoTag(log.args.memo)]));

const readAll = async (
  readRange: ReadRange,
  ranges: ReadonlyArray<BlockRange>,
): Promise<ReadonlyArray<Hex>> => {
  const tags: Array<Hex> = [];
  for (let at = 0; at < ranges.length; at += PARALLEL_RANGES) {
    const batch = await Promise.all(ranges.slice(at, at + PARALLEL_RANGES).map(readRange));
    tags.push(...batch.flat());
  }
  return tags;
};

export const shieldMemoTags = (
  client: GhostClientData,
  pool: ChainContract,
): Promise<Result<ReadonlyArray<Hex>, ChainError>> =>
  Result.tryPromise({
    try: async () => {
      const latest = await toPublicClient(client).getBlockNumber();
      return readAll(
        rangeReader(client, pool),
        blockRanges(BigInt(pool.blockCreated ?? 0), latest),
      );
    },
    catch: toChainError,
  });
