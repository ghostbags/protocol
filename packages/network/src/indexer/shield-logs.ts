import { Result } from "better-result";
import { createPublicClient, http, parseAbiItem } from "viem";
import type { Address, Hex } from "viem";
import type { BlockRange } from "./log-follower.ts";
import { ChainReadError } from "./log-follower.ts";
import type { ShieldMemoLog } from "./shield-memos.ts";

export const SHIELD_QUEUED_EVENT = parseAbiItem(
  "event ShieldQueued(uint256 indexed shieldId, address indexed depositor, address indexed token, uint256 amount, uint256 appId, (uint32 asset, uint16 protocolFeeBps, uint16 appFeeBps, uint256 protocolFee, uint256 appFee, uint256 netAmount) quote, bytes hiddenOwner, bytes memo)",
);

type RawShieldLog = {
  readonly args: {
    readonly shieldId?: bigint | undefined;
    readonly memo?: Hex | undefined;
  };
  readonly blockNumber: bigint | null;
  readonly transactionHash: Hex | null;
};

const toShieldLog = (log: RawShieldLog): ReadonlyArray<ShieldMemoLog> =>
  log.args.shieldId === undefined ||
  log.args.memo === undefined ||
  log.blockNumber === null ||
  log.transactionHash === null
    ? []
    : [
        {
          shieldId: log.args.shieldId,
          memo: log.args.memo,
          blockNumber: log.blockNumber,
          transactionHash: log.transactionHash,
        },
      ];

export type ShieldLogReader = {
  readonly read: (
    range: BlockRange,
  ) => Promise<Result<ReadonlyArray<ShieldMemoLog>, ChainReadError>>;
};

export const shieldLogReader = (rpcUrl: string, pool: Address): ShieldLogReader => {
  const client = createPublicClient({ transport: http(rpcUrl) });
  return {
    read: (range) =>
      Result.tryPromise({
        try: async () =>
          (
            await client.getLogs({
              address: pool,
              event: SHIELD_QUEUED_EVENT,
              fromBlock: range.from,
              toBlock: range.to,
              strict: true,
            })
          ).flatMap(toShieldLog),
        catch: (cause) =>
          new ChainReadError({
            message: `The indexer cannot read the ShieldQueued logs of blocks ${range.from} to ${range.to}.`,
            cause,
          }),
      }),
  };
};
