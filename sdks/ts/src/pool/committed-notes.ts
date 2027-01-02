import { Result } from "better-result";
import type { Hash, Hex } from "viem";
import type { Address } from "../chains/types.ts";
import type { GhostClientData } from "../client/create-ghost-client.ts";
import { toPublicClient } from "../client/viem-clients.ts";
import { ghostPoolAbi } from "../contracts/ghost-pool-abi.ts";
import { toChainError } from "../errors/to-chain-error.ts";
import type { ChainError } from "../errors/to-chain-error.ts";
import { blockRanges, readInRanges } from "./block-ranges.ts";
import type { BlockRange } from "./block-ranges.ts";

export type CommittedNotes = {
  readonly transactionHash: Hash;
  readonly blockNumber: bigint;
  readonly firstLeafIndex: bigint;
};

const readRange =
  (client: GhostClientData, pool: Address, commitment: Hex) =>
  async (range: BlockRange): Promise<ReadonlyArray<CommittedNotes>> =>
    (
      await toPublicClient(client).getContractEvents({
        address: pool,
        abi: ghostPoolAbi,
        eventName: "NotesCommitted",
        ...range,
      })
    ).flatMap((log) =>
      log.args.commitments?.[0]?.toLowerCase() === commitment.toLowerCase() &&
      log.args.firstLeafIndex !== undefined
        ? [
            {
              transactionHash: log.transactionHash,
              blockNumber: log.blockNumber,
              firstLeafIndex: log.args.firstLeafIndex,
            },
          ]
        : [],
    );

export const latestBlock = (client: GhostClientData): Promise<Result<bigint, ChainError>> =>
  Result.tryPromise({
    try: () => toPublicClient(client).getBlockNumber({ cacheTime: 0 }),
    catch: toChainError,
  });

export const findCommittedNotes = (
  client: GhostClientData,
  pool: Address,
  fromBlock: bigint,
  commitment: Hex,
): Promise<Result<CommittedNotes | undefined, ChainError>> =>
  Result.tryPromise({
    try: async () => {
      const latest = await toPublicClient(client).getBlockNumber({ cacheTime: 0 });
      const found = await readInRanges(
        readRange(client, pool, commitment),
        blockRanges(fromBlock, latest),
      );
      return found.at(0);
    },
    catch: toChainError,
  });
