import { Result } from "better-result";
import type { Hex } from "viem";
import type { ChainContract } from "../chains/types.ts";
import type { GhostClientData } from "../client/create-ghost-client.ts";
import { toPublicClient } from "../client/viem-clients.ts";
import { ghostPoolAbi } from "../contracts/ghost-pool-abi.ts";
import { blockRanges, readInRanges } from "./block-ranges.ts";
import type { BlockRange } from "./block-ranges.ts";
import { toChainError } from "../errors/to-chain-error.ts";
import type { ChainError } from "../errors/to-chain-error.ts";

const TAG_START = 4;
const TAG_END = 36;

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

export const shieldMemoTags = (
  client: GhostClientData,
  pool: ChainContract,
): Promise<Result<ReadonlyArray<Hex>, ChainError>> =>
  Result.tryPromise({
    try: async () => {
      const latest = await toPublicClient(client).getBlockNumber();
      return readInRanges(
        rangeReader(client, pool),
        blockRanges(BigInt(pool.blockCreated ?? 0), latest),
      );
    },
    catch: toChainError,
  });
