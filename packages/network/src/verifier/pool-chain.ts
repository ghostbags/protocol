import { Result } from "better-result";
import { createPublicClient, http, parseAbi } from "viem";
import type { Address, Hex } from "viem";
import type { BlockRange } from "../indexer/log-follower.ts";
import { ChainReadError } from "../indexer/log-follower.ts";
import type { PoolState } from "./commit-shields.ts";
import type { PoolLog } from "./pool-view.ts";

export const POOL_VIEW_EVENTS = parseAbi([
  "struct ShieldQuote { uint32 asset; uint16 protocolFeeBps; uint16 appFeeBps; uint256 protocolFee; uint256 appFee; uint256 netAmount; }",
  "event ShieldQueued(uint256 indexed shieldId, address indexed depositor, address indexed token, uint256 amount, uint256 appId, ShieldQuote quote, bytes hiddenOwner, bytes memo)",
  "event ShieldApproved(uint256 indexed shieldId)",
  "event ShieldCommitted(uint256 indexed shieldId, uint256 leafIndex)",
  "event NotesCommitted(uint256 indexed firstLeafIndex, bytes[] commitments, bytes[] memos, bytes newRoot)",
]);

export const POOL_STATE_ABI = parseAbi([
  "function nonce() view returns (uint256)",
  "function currentRoot() view returns (bytes)",
]);

export type PoolChain = {
  readonly chainId: () => Promise<Result<bigint, ChainReadError>>;
  readonly head: () => Promise<Result<bigint, ChainReadError>>;
  readonly readLogs: (range: BlockRange) => Promise<Result<ReadonlyArray<PoolLog>, ChainReadError>>;
  readonly readState: () => Promise<Result<PoolState, ChainReadError>>;
};

type RawArgs = {
  readonly shieldId?: unknown;
  readonly quote?: unknown;
  readonly hiddenOwner?: unknown;
  readonly memo?: unknown;
  readonly firstLeafIndex?: unknown;
  readonly commitments?: unknown;
  readonly memos?: unknown;
  readonly newRoot?: unknown;
};

type RawLog = {
  readonly eventName: string;
  readonly args: RawArgs;
  readonly blockNumber: bigint | null;
  readonly transactionHash: Hex | null;
};

const isBigint = (value: unknown): value is bigint => typeof value === "bigint";

const isHexValue = (value: unknown): value is Hex =>
  typeof value === "string" && value.startsWith("0x");

const isHexList = (value: unknown): value is ReadonlyArray<Hex> =>
  Array.isArray(value) && value.every(isHexValue);

const quoteOf = (
  value: unknown,
): { readonly asset: number; readonly netAmount: bigint } | undefined =>
  typeof value === "object" &&
  value !== null &&
  "asset" in value &&
  typeof value.asset === "number" &&
  "netAmount" in value &&
  isBigint(value.netAmount)
    ? { asset: value.asset, netAmount: value.netAmount }
    : undefined;

const queuedLog = (args: RawArgs): ReadonlyArray<PoolLog> => {
  const { shieldId, hiddenOwner, memo } = args;
  const quote = quoteOf(args.quote);
  return quote !== undefined && isBigint(shieldId) && isHexValue(hiddenOwner) && isHexValue(memo)
    ? [
        {
          kind: "queued",
          shieldId,
          asset: quote.asset,
          netAmount: quote.netAmount,
          hiddenOwner,
          memo,
        },
      ]
    : [];
};

const stepLog = (kind: "approved" | "committed", args: RawArgs): ReadonlyArray<PoolLog> => {
  const { shieldId } = args;
  return isBigint(shieldId) ? [{ kind, shieldId }] : [];
};

const notesLog = (log: RawLog): ReadonlyArray<PoolLog> => {
  const { firstLeafIndex, commitments, memos, newRoot } = log.args;
  return isBigint(firstLeafIndex) &&
    isHexList(commitments) &&
    isHexList(memos) &&
    isHexValue(newRoot) &&
    log.blockNumber !== null &&
    log.transactionHash !== null
    ? [
        {
          kind: "notes",
          notes: {
            firstLeafIndex,
            commitments,
            memos,
            newRoot,
            blockNumber: log.blockNumber,
            transactionHash: log.transactionHash,
          },
        },
      ]
    : [];
};

export const toPoolLogs = (log: RawLog): ReadonlyArray<PoolLog> => {
  switch (log.eventName) {
    case "ShieldQueued":
      return queuedLog(log.args);
    case "ShieldApproved":
      return stepLog("approved", log.args);
    case "ShieldCommitted":
      return stepLog("committed", log.args);
    case "NotesCommitted":
      return notesLog(log);
    default:
      return [];
  }
};

const readError =
  (message: string) =>
  (cause: unknown): ChainReadError =>
    new ChainReadError({ message, cause });

export const poolChain = (rpcUrl: string, pool: Address): PoolChain => {
  const client = createPublicClient({ transport: http(rpcUrl) });
  const readState = async (): Promise<Result<PoolState, ChainReadError>> =>
    Result.tryPromise({
      try: async () => {
        const blockNumber = await client.getBlockNumber();
        const [nonce, root] = await Promise.all([
          client.readContract({
            address: pool,
            abi: POOL_STATE_ABI,
            functionName: "nonce",
            blockNumber,
          }),
          client.readContract({
            address: pool,
            abi: POOL_STATE_ABI,
            functionName: "currentRoot",
            blockNumber,
          }),
        ]);
        return { nonce, root };
      },
      catch: readError(`The verifier node cannot read the nonce and the root of the Pool ${pool}.`),
    });
  return {
    chainId: () =>
      Result.tryPromise({
        try: async () => BigInt(await client.getChainId()),
        catch: readError("The verifier node cannot read the chain ID."),
      }),
    head: () =>
      Result.tryPromise({
        try: () => client.getBlockNumber(),
        catch: readError("The verifier node cannot read the latest block number."),
      }),
    readLogs: (range) =>
      Result.tryPromise({
        try: async () =>
          (
            await client.getLogs({
              address: pool,
              events: POOL_VIEW_EVENTS,
              fromBlock: range.from,
              toBlock: range.to,
              strict: true,
            })
          ).flatMap(toPoolLogs),
        catch: readError(
          `The verifier node cannot read the Pool logs of blocks ${range.from} to ${range.to}.`,
        ),
      }),
    readState,
  };
};
