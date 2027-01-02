import { Result } from "better-result";
import {
  BaseError,
  createPublicClient,
  decodeFunctionResult,
  encodeFunctionData,
  ExecutionRevertedError,
  http,
  parseAbi,
} from "viem";
import type { Address, Hex } from "viem";
import type { BlockRange } from "../indexer/log-follower.ts";
import { ChainReadError } from "../indexer/log-follower.ts";
import type { PoolState } from "./commit-shields.ts";
import type { PoolLog, PoolView } from "./pool-view.ts";
import type {
  PoolSnapshot,
  TokenTransfer,
  TransactChain,
  UnshieldQuote,
} from "./transact-shared.ts";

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
  "function nullifierSpent(bytes nullifier) view returns (bool)",
  "function settings() view returns (address)",
  "function quoteUnshield(address token, uint256 amount, uint256 appId) view returns ((uint16 protocolFeeBps, uint16 appFeeBps, uint256 protocolFee, uint256 appFee, uint256 netAmount, address protocolFeeRecipient, address appFeeRecipient))",
]);

export const TOKEN_TRANSFER_ABI = parseAbi([
  "function transfer(address to, uint256 amount) returns (bool)",
]);

export const POOL_SETTINGS_ABI = parseAbi([
  "function poolSettings(address token) view returns ((bool shieldsPaused, uint32 asset, uint16 protocolFeeBps, uint64 minShield, uint64 maxShield, uint64 poolCap))",
  "function assetOf(address token) view returns (uint32)",
]);

export type PoolChain = {
  readonly chainId: () => Promise<Result<bigint, ChainReadError>>;
  readonly head: () => Promise<Result<bigint, ChainReadError>>;
  readonly readLogs: (range: BlockRange) => Promise<Result<ReadonlyArray<PoolLog>, ChainReadError>>;
  readonly readState: () => Promise<Result<PoolState, ChainReadError>>;
  readonly spent: (nullifier: Hex) => Promise<Result<boolean, ChainReadError>>;
  readonly assetOf: (token: Address) => Promise<Result<number, ChainReadError>>;
  readonly quoteUnshield: (
    token: Address,
    amount: bigint,
    appId: bigint,
  ) => Promise<Result<UnshieldQuote, ChainReadError>>;
  readonly poolCanPay: (transfer: TokenTransfer) => Promise<Result<boolean, ChainReadError>>;
};

const isRevert = (cause: unknown): boolean =>
  cause instanceof BaseError &&
  cause.walk((inner) => inner instanceof ExecutionRevertedError) !== null;

const transferSucceeded = (data: Hex | undefined): boolean =>
  data === undefined ||
  data === "0x" ||
  Result.try(() =>
    decodeFunctionResult({ abi: TOKEN_TRANSFER_ABI, functionName: "transfer", data }),
  ).unwrapOr(false);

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
        const blockNumber = await client.getBlockNumber({ cacheTime: 0 });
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
    spent: (nullifier) =>
      Result.tryPromise({
        try: () =>
          client.readContract({
            address: pool,
            abi: POOL_STATE_ABI,
            functionName: "nullifierSpent",
            args: [nullifier],
          }),
        catch: readError(`The verifier node cannot read the nullifiers of the Pool ${pool}.`),
      }),
    assetOf: (token) =>
      Result.tryPromise({
        try: async () => {
          const settings = await client.readContract({
            address: pool,
            abi: POOL_STATE_ABI,
            functionName: "settings",
          });
          return client.readContract({
            address: settings,
            abi: POOL_SETTINGS_ABI,
            functionName: "assetOf",
            args: [token],
          });
        },
        catch: readError(`The verifier node cannot read the token settings of the Pool ${pool}.`),
      }),
    quoteUnshield: (token, amount, appId) =>
      Result.tryPromise({
        try: () =>
          client.readContract({
            address: pool,
            abi: POOL_STATE_ABI,
            functionName: "quoteUnshield",
            args: [token, amount, appId],
          }),
        catch: readError(`The verifier node cannot read the unshield fees of the Pool ${pool}.`),
      }),
    poolCanPay: async (transfer) => {
      const called = await Result.tryPromise({
        try: () =>
          client.call({
            account: pool,
            to: transfer.token,
            data: encodeFunctionData({
              abi: TOKEN_TRANSFER_ABI,
              functionName: "transfer",
              args: [transfer.to, transfer.amount],
            }),
          }),
        catch: (cause) => ({ cause }),
      });
      if (called.isOk()) {
        return Result.ok(transferSucceeded(called.value.data));
      }
      return isRevert(called.error.cause)
        ? Result.ok(false)
        : Result.err(
            readError(`The verifier node cannot check a token transfer of the Pool ${pool}.`)(
              called.error.cause,
            ),
          );
    },
  };
};

export type TransactChainDeps = {
  readonly chainId: bigint;
  readonly pool: Address;
  readonly chain: Pick<
    PoolChain,
    "readState" | "spent" | "assetOf" | "quoteUnshield" | "poolCanPay"
  >;
  readonly view: () => PoolView;
  readonly retries: number;
  readonly retryMs: number;
  readonly sleep: (ms: number) => Promise<void>;
};

const bare = (value: Hex): string => value.slice(2).toLowerCase();

const snapshotOf = (view: PoolView, state: PoolState): PoolSnapshot | undefined =>
  view.notes.status === "synced" && bare(view.notes.root) === bare(state.root)
    ? { nonce: state.nonce, root: state.root, tree: view.notes.tree, recentRoots: view.recentRoots }
    : undefined;

const notInSync = (): ChainReadError =>
  new ChainReadError({
    message: "The Pool logs that this node has read do not give the current root of the Pool yet.",
    cause: undefined,
  });

export const poolTransactChain = (deps: TransactChainDeps): TransactChain => ({
  chainId: deps.chainId,
  pool: deps.pool,
  view: async () => {
    let failure: ChainReadError = notInSync();
    for (let tries = 0; tries <= deps.retries; tries += 1) {
      const state = await deps.chain.readState();
      const snapshot = state.isOk() ? snapshotOf(deps.view(), state.value) : undefined;
      if (snapshot !== undefined) {
        return Result.ok(snapshot);
      }
      failure = state.isErr() ? state.error : notInSync();
      await deps.sleep(deps.retryMs);
    }
    return Result.err(failure);
  },
  spent: async (nullifiers) => {
    const [first, second] = await Promise.all([
      deps.chain.spent(nullifiers[0]),
      deps.chain.spent(nullifiers[1]),
    ]);
    return Result.all([first, second]).map(([a, b]) => [a, b] as const);
  },
  assetOf: deps.chain.assetOf,
  quoteUnshield: deps.chain.quoteUnshield,
  poolCanPay: deps.chain.poolCanPay,
});
