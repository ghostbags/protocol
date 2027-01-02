import { Result } from "better-result";
import { createPublicClient, http, parseAbiItem } from "viem";
import type { Address, Hex } from "viem";
import type { BundleRegisteredLog } from "./bundles.ts";
import type { BlockRange } from "./log-follower.ts";
import { ChainReadError } from "./log-follower.ts";

export const BUNDLE_REGISTERED_EVENT = parseAbiItem(
  "event BundleRegistered(bytes32 indexed commitment, bytes keyBundle)",
);

type RawBundleLog = {
  readonly args: { readonly commitment?: Hex | undefined; readonly keyBundle?: Hex | undefined };
  readonly blockNumber: bigint | null;
  readonly transactionHash: Hex | null;
};

const toBundleLog = (log: RawBundleLog): ReadonlyArray<BundleRegisteredLog> =>
  log.args.commitment === undefined ||
  log.args.keyBundle === undefined ||
  log.blockNumber === null ||
  log.transactionHash === null
    ? []
    : [
        {
          commitment: log.args.commitment,
          keyBundle: log.args.keyBundle,
          blockNumber: log.blockNumber,
          transactionHash: log.transactionHash,
        },
      ];

export type DirectoryReader = {
  readonly head: () => Promise<Result<bigint, ChainReadError>>;
  readonly read: (
    range: BlockRange,
  ) => Promise<Result<ReadonlyArray<BundleRegisteredLog>, ChainReadError>>;
};

export const directoryReader = (rpcUrl: string, directory: Address): DirectoryReader => {
  const client = createPublicClient({ transport: http(rpcUrl) });
  return {
    head: () =>
      Result.tryPromise({
        try: () => client.getBlockNumber({ cacheTime: 0 }),
        catch: (cause) =>
          new ChainReadError({ message: "The indexer cannot read the chain head.", cause }),
      }),
    read: (range) =>
      Result.tryPromise({
        try: async () =>
          (
            await client.getLogs({
              address: directory,
              event: BUNDLE_REGISTERED_EVENT,
              fromBlock: range.from,
              toBlock: range.to,
              strict: true,
            })
          ).flatMap(toBundleLog),
        catch: (cause) =>
          new ChainReadError({
            message: `The indexer cannot read the GhostDirectory logs of blocks ${range.from} to ${range.to}.`,
            cause,
          }),
      }),
  };
};
