import { appendLeaves, EMPTY_NOTE_TREE, noteTreeRoot } from "@ghostbags/crypto";
import type { NoteTree } from "@ghostbags/crypto";
import { Result } from "better-result";
import { createPublicClient, http, isHex, parseAbi } from "viem";
import type { Address, Hex } from "viem";
import type { BlockRange } from "../indexer/log-follower.ts";
import { ChainReadError } from "../indexer/log-follower.ts";
import type { PoolState } from "./commit-shields.ts";
import type { PoolLog } from "./pool-view.ts";
import type { PoolView, TransactChain } from "./transact.ts";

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

export const TRANSACT_POOL_ABI = parseAbi([
  "function nonce() view returns (uint256)",
  "function currentRoot() view returns (bytes)",
  "function nullifierSpent(bytes nullifier) view returns (bool)",
  "function settings() view returns (address)",
]);

export const POOL_SETTINGS_ABI = parseAbi([
  "function poolSettings(address token) view returns ((bool shieldsPaused, uint32 asset, uint16 protocolFeeBps, uint64 minShield, uint64 maxShield, uint64 poolCap))",
]);

export const RECENT_ROOTS = 100;

export type IndexedNote = {
  readonly leafIndex: number;
  readonly commitment: Hex;
  readonly transactionHash: Hex;
};

export type NotesPage = {
  readonly notes: ReadonlyArray<IndexedNote>;
  readonly next: number | undefined;
};

export type NoteHistory = {
  readonly tree: NoteTree;
  readonly roots: ReadonlyArray<Hex>;
  readonly lastTransaction: Hex | undefined;
};

const isObject = (value: unknown): value is object =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isIndexedNote = (value: unknown): value is IndexedNote =>
  isObject(value) &&
  "leafIndex" in value &&
  typeof value.leafIndex === "number" &&
  "commitment" in value &&
  typeof value.commitment === "string" &&
  isHex(value.commitment, { strict: true }) &&
  "transactionHash" in value &&
  typeof value.transactionHash === "string" &&
  isHex(value.transactionHash, { strict: true });

export const decodeNotesPage = (value: unknown): NotesPage | undefined => {
  if (
    !isObject(value) ||
    !("notes" in value) ||
    !Array.isArray(value.notes) ||
    !("next" in value)
  ) {
    return undefined;
  }
  const notes: ReadonlyArray<unknown> = value.notes;
  const next = value.next;
  return notes.every(isIndexedNote) && (next === null || typeof next === "number")
    ? { notes, next: next ?? undefined }
    : undefined;
};

const prefixed = (value: string): Hex => `0x${value}`;

const rootOf = (tree: NoteTree): Result<Hex, ChainReadError> =>
  noteTreeRoot(tree)
    .map(prefixed)
    .mapError(
      (cause) => new ChainReadError({ message: "The node cannot hash the note tree.", cause }),
    );

export const emptyHistory = (): Result<NoteHistory, ChainReadError> =>
  rootOf(EMPTY_NOTE_TREE).map((root) => ({
    tree: EMPTY_NOTE_TREE,
    roots: [root],
    lastTransaction: undefined,
  }));

type Group = { readonly transactionHash: Hex; readonly leaves: ReadonlyArray<string> };

const groupsOf = (notes: ReadonlyArray<IndexedNote>): ReadonlyArray<Group> => {
  const groups: Array<{ transactionHash: Hex; leaves: Array<string> }> = [];
  for (const note of notes) {
    const leaf = note.commitment.slice(2).toLowerCase();
    const last = groups.at(-1);
    if (last !== undefined && last.transactionHash === note.transactionHash) {
      last.leaves.push(leaf);
    } else {
      groups.push({ transactionHash: note.transactionHash, leaves: [leaf] });
    }
  }
  return groups;
};

const addGroup = (history: NoteHistory, group: Group): Result<NoteHistory, ChainReadError> =>
  appendLeaves(history.tree, group.leaves)
    .mapError(
      (cause) =>
        new ChainReadError({ message: "The Indexer gave a note that is not a digest.", cause }),
    )
    .andThen((tree) =>
      rootOf(tree).map((root) => {
        const continues = history.lastTransaction === group.transactionHash;
        const earlier = continues ? history.roots.slice(0, -1) : history.roots;
        return {
          tree,
          roots: [...earlier, root].slice(-RECENT_ROOTS),
          lastTransaction: group.transactionHash,
        };
      }),
    );

export const addNotes = (
  history: NoteHistory,
  notes: ReadonlyArray<IndexedNote>,
): Result<NoteHistory, ChainReadError> =>
  groupsOf(notes.filter((note) => note.leafIndex >= history.tree.size)).reduce<
    Result<NoteHistory, ChainReadError>
  >((current, group) => current.andThen((value) => addGroup(value, group)), Result.ok(history));

export type NotesSource = (from: number) => Promise<Result<NotesPage, ChainReadError>>;

const notesFailed = (cause: unknown): ChainReadError =>
  new ChainReadError({ message: "The node cannot read the notes from the Indexer.", cause });

type Fetched = { readonly ok: boolean; readonly status: number; readonly body: unknown };

export const indexerNotes =
  (indexerUrl: string): NotesSource =>
  async (from) =>
    (
      await Result.tryPromise({
        try: async (): Promise<Fetched> => {
          const response = await fetch(`${indexerUrl.replace(/\/+$/, "")}/notes?from=${from}`, {
            signal: AbortSignal.timeout(10_000),
          });
          const body: unknown = await response.json();
          return { ok: response.ok, status: response.status, body };
        },
        catch: notesFailed,
      })
    ).andThen((fetched) => {
      const page = fetched.ok ? decodeNotesPage(fetched.body) : undefined;
      return page === undefined
        ? Result.err(notesFailed(`The Indexer answered ${fetched.status}.`))
        : Result.ok(page);
    });

export const syncHistory = async (
  history: NoteHistory,
  source: NotesSource,
): Promise<Result<NoteHistory, ChainReadError>> => {
  let current = history;
  for (;;) {
    const page = await source(current.tree.size);
    if (page.isErr()) {
      return page;
    }
    const added = addNotes(current, page.value.notes);
    if (added.isErr()) {
      return added;
    }
    current = added.value;
    if (page.value.next === undefined || page.value.notes.length === 0) {
      return Result.ok(current);
    }
  }
};

export type OnChainPool = {
  readonly nonce: bigint;
  readonly root: Hex;
};

export type PoolReads = {
  readonly chainId: () => Promise<Result<bigint, ChainReadError>>;
  readonly state: () => Promise<Result<OnChainPool, ChainReadError>>;
  readonly spent: (nullifier: Hex) => Promise<Result<boolean, ChainReadError>>;
  readonly assetOf: (token: Address) => Promise<Result<number, ChainReadError>>;
};

const readFailed = (message: string) => (cause: unknown) => new ChainReadError({ message, cause });

export const poolReads = (rpcUrl: string, pool: Address): PoolReads => {
  const client = createPublicClient({ transport: http(rpcUrl) });
  return {
    chainId: () =>
      Result.tryPromise({
        try: async () => BigInt(await client.getChainId()),
        catch: readFailed("The node cannot read the chain id."),
      }),
    state: () =>
      Result.tryPromise({
        try: async () => {
          const blockNumber = await client.getBlockNumber({ cacheTime: 0 });
          const [nonce, root] = await Promise.all([
            client.readContract({
              address: pool,
              abi: TRANSACT_POOL_ABI,
              functionName: "nonce",
              blockNumber,
            }),
            client.readContract({
              address: pool,
              abi: TRANSACT_POOL_ABI,
              functionName: "currentRoot",
              blockNumber,
            }),
          ]);
          return { nonce, root };
        },
        catch: readFailed("The node cannot read the nonce and the root of the Pool."),
      }),
    spent: (nullifier) =>
      Result.tryPromise({
        try: () =>
          client.readContract({
            address: pool,
            abi: TRANSACT_POOL_ABI,
            functionName: "nullifierSpent",
            args: [nullifier],
          }),
        catch: readFailed("The node cannot read the nullifiers of the Pool."),
      }),
    assetOf: (token) =>
      Result.tryPromise({
        try: async () => {
          const settings = await client.readContract({
            address: pool,
            abi: TRANSACT_POOL_ABI,
            functionName: "settings",
          });
          const read = await client.readContract({
            address: settings,
            abi: POOL_SETTINGS_ABI,
            functionName: "poolSettings",
            args: [token],
          });
          return read.asset;
        },
        catch: readFailed("The node cannot read the token settings of the Pool."),
      }),
  };
};

export type PoolChainDeps = {
  readonly chainId: bigint;
  readonly pool: Address;
  readonly reads: PoolReads;
  readonly notes: NotesSource;
  readonly retries: number;
  readonly retryMs: number;
};

const sameHex = (left: Hex, right: Hex): boolean => left.toLowerCase() === right.toLowerCase();

const sleep = (ms: number): Promise<void> =>
  new Promise((done) => {
    setTimeout(done, ms);
  });

export const poolTransactChain = (deps: PoolChainDeps): Result<TransactChain, ChainReadError> =>
  emptyHistory().map((empty) => {
    let history = empty;

    const attempt = async (): Promise<Result<PoolView | undefined, ChainReadError>> =>
      Result.gen(async function* () {
        const onChain = yield* Result.await(deps.reads.state());
        const synced = yield* Result.await(syncHistory(history, deps.notes));
        history = synced;
        const root = synced.roots.at(-1) ?? onChain.root;
        return Result.ok(
          sameHex(root, onChain.root)
            ? {
                nonce: onChain.nonce,
                root: onChain.root,
                tree: synced.tree,
                recentRoots: synced.roots,
              }
            : undefined,
        );
      });

    const view = async (): Promise<Result<PoolView, ChainReadError>> => {
      for (let tries = 0; tries <= deps.retries; tries += 1) {
        const result = await attempt();
        if (result.isErr()) {
          return result;
        }
        if (result.value !== undefined) {
          return Result.ok(result.value);
        }
        await sleep(deps.retryMs);
      }
      history = empty;
      return Result.err(
        new ChainReadError({
          message: "The notes of the Indexer do not give the current root of the Pool.",
          cause: undefined,
        }),
      );
    };

    return {
      chainId: deps.chainId,
      pool: deps.pool,
      view,
      spent: async (nullifiers) => {
        const [first, second] = await Promise.all(nullifiers.map(deps.reads.spent));
        return first !== undefined && second !== undefined
          ? Result.all([first, second]).map(([a, b]) => [a, b] as const)
          : Result.err(new ChainReadError({ message: "No nullifier to read.", cause: undefined }));
      },
      assetOf: deps.reads.assetOf,
    };
  });
