import { Result } from "better-result";
import { createPublicClient, http, parseAbiItem } from "viem";
import type { Address, Hex } from "viem";
import type { BlockRange } from "./log-follower.ts";
import { ChainReadError } from "./log-follower.ts";
import type { NotesCommittedLog } from "./notes.ts";

export const NOTES_COMMITTED_EVENT = parseAbiItem(
  "event NotesCommitted(uint256 indexed firstLeafIndex, bytes[] commitments, bytes[] memos, bytes newRoot)",
);

type RawNotesLog = {
  readonly args: {
    readonly firstLeafIndex?: bigint | undefined;
    readonly commitments?: ReadonlyArray<Hex> | undefined;
    readonly memos?: ReadonlyArray<Hex> | undefined;
    readonly newRoot?: Hex | undefined;
  };
  readonly blockNumber: bigint | null;
  readonly transactionHash: Hex | null;
};

const toNotesLog = (log: RawNotesLog): ReadonlyArray<NotesCommittedLog> =>
  log.args.firstLeafIndex === undefined ||
  log.args.commitments === undefined ||
  log.args.memos === undefined ||
  log.args.newRoot === undefined ||
  log.blockNumber === null ||
  log.transactionHash === null
    ? []
    : [
        {
          firstLeafIndex: log.args.firstLeafIndex,
          commitments: log.args.commitments,
          memos: log.args.memos,
          newRoot: log.args.newRoot,
          blockNumber: log.blockNumber,
          transactionHash: log.transactionHash,
        },
      ];

export type PoolReader = {
  readonly read: (
    range: BlockRange,
  ) => Promise<Result<ReadonlyArray<NotesCommittedLog>, ChainReadError>>;
};

export const poolReader = (rpcUrl: string, pool: Address): PoolReader => {
  const client = createPublicClient({ transport: http(rpcUrl) });
  return {
    read: (range) =>
      Result.tryPromise({
        try: async () =>
          (
            await client.getLogs({
              address: pool,
              event: NOTES_COMMITTED_EVENT,
              fromBlock: range.from,
              toBlock: range.to,
              strict: true,
            })
          ).flatMap(toNotesLog),
        catch: (cause) =>
          new ChainReadError({
            message: `The indexer cannot read the Pool logs of blocks ${range.from} to ${range.to}.`,
            cause,
          }),
      }),
  };
};
