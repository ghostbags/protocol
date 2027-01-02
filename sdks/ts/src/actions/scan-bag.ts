import {
  EMPTY_NOTE_FRONTIER,
  frontierRoot,
  noteNullifier,
  openHandshakeMemo,
  openSentHandshake,
  outgoingMemoTag,
} from "@ghostbags/crypto";
import type { Bag, CryptoNotLoadedError } from "@ghostbags/crypto";
import { Result } from "better-result";
import type { BagNote, BagState, TokenAsset } from "../bag/bag-state.ts";
import { checkBagState } from "../bag/check-bag-state.ts";
import type { Address } from "../chains/types.ts";
import type { GhostClientData } from "../client/create-ghost-client.ts";
import { ghostPoolAddress } from "../contracts/ghost-pool-address.ts";
import type { BagStateMismatchError } from "../errors/bag-state-mismatch-error.ts";
import type { ContractNotDeployedError } from "../errors/contract-not-deployed-error.ts";
import type { IndexerUnavailableError } from "../errors/indexer-unavailable-error.ts";
import type { InvalidIndexerNotesError } from "../errors/invalid-indexer-notes-error.ts";
import type { ServiceNotConfiguredError } from "../errors/service-not-configured-error.ts";
import type { ChainError } from "../errors/to-chain-error.ts";
import { UnknownAssetError } from "../errors/unknown-asset-error.ts";
import { poolSpentNullifiers } from "../pool/spent-nullifiers.ts";
import type { SpentNullifiers } from "../pool/spent-nullifiers.ts";
import { tokenAssets } from "../pool/token-assets.ts";
import { addNotes } from "../scan/add-notes.ts";
import { checkRecentRoot, checkRootOfNotes } from "../scan/check-root.ts";
import type { FoundNote, ScanKeys } from "../scan/add-notes.ts";
import { getNotes } from "../services/get-notes.ts";
import type { NotesSnapshot } from "../services/get-notes.ts";
import { indexerOf } from "../services/indexer-of.ts";
import { throwOnError } from "../shell/throw-on-error.ts";

export type ScanBagParameters = {
  readonly bag: Bag;
  readonly state?: BagState;
};

export type ScanBagReturnType = BagState;

export type ScanBagErrorType =
  | BagStateMismatchError
  | ChainError
  | ContractNotDeployedError
  | CryptoNotLoadedError
  | IndexerUnavailableError
  | InvalidIndexerNotesError
  | ServiceNotConfiguredError
  | UnknownAssetError;

const bagKeys = (bag: Bag): ScanKeys => ({
  owner: bag.owner,
  selfChannel: bag.selfChannel,
  nullifierOf: (commitment) => noteNullifier(commitment, bag.spendingKey),
  handshakes: {
    open: (memo, commitment) => openHandshakeMemo({ bag, memo, commitment }),
    outgoingTag: (outgoingIndex) => outgoingMemoTag(bag, outgoingIndex),
    openSent: (outgoingIndex, memo) => openSentHandshake({ bag, outgoingIndex, memo }),
  },
});

const emptyState = (
  chainId: number,
  pool: Address,
  owner: string,
): Result<BagState, CryptoNotLoadedError> =>
  frontierRoot(EMPTY_NOTE_FRONTIER).map((root) => ({
    chainId,
    pool,
    owner,
    tree: EMPTY_NOTE_FRONTIER,
    root: `0x${root}`,
    channels: { self: { nextMessage: 1 }, inbound: [], outbound: [], nextOutgoingIndex: 0 },
    tokens: [],
    notes: [],
  }));

const startState = (
  client: GhostClientData,
  pool: Address,
  parameters: ScanBagParameters,
): Result<BagState, BagStateMismatchError | CryptoNotLoadedError> =>
  parameters.state === undefined
    ? emptyState(client.chain.id, pool, parameters.bag.owner)
    : checkBagState(parameters.state, {
        chainId: client.chain.id,
        pool,
        owner: parameters.bag.owner,
        action: "scan",
        hint: "Pass the state that scanBag gave for this Bag on this Pool, or no state.",
      });

const isBehind = (state: BagState, snapshot: NotesSnapshot): boolean =>
  snapshot.noteCount < state.tree.size;

const hasAllAssets = (
  tokens: ReadonlyArray<TokenAsset>,
  found: ReadonlyArray<FoundNote>,
): boolean => found.every((note) => tokens.some((token) => token.asset === note.asset));

const knownTokens = async (
  client: GhostClientData,
  pool: Address,
  tokens: ReadonlyArray<TokenAsset>,
  found: ReadonlyArray<FoundNote>,
): Promise<Result<ReadonlyArray<TokenAsset>, ChainError>> =>
  hasAllAssets(tokens, found) ? Result.ok(tokens) : tokenAssets(client, pool);

const withToken =
  (tokens: ReadonlyArray<TokenAsset>) =>
  (note: FoundNote): Result<BagNote, UnknownAssetError> => {
    const token = tokens.find((known) => known.asset === note.asset)?.token;
    return token === undefined
      ? Result.err(
          new UnknownAssetError({
            asset: note.asset,
            message: `A note of the Bag has asset ${note.asset}, but the pool settings have no token with that asset.`,
          }),
        )
      : Result.ok({ ...note, token, spent: false });
  };

const withSpentStatus = async (
  state: BagState,
  spentNullifiers: SpentNullifiers,
): Promise<Result<BagState, ChainError>> => {
  const unspent = state.notes.filter((note) => !note.spent);
  if (unspent.length === 0) {
    return Result.ok(state);
  }
  return (await spentNullifiers(unspent.map((note) => note.nullifier))).map((flags) => {
    const spent = new Set(
      unspent.filter((_, at) => flags[at] === true).map((note) => note.nullifier),
    );
    return {
      ...state,
      notes: state.notes.map((note) =>
        spent.has(note.nullifier) ? { ...note, spent: true } : note,
      ),
    };
  });
};

const scanNewNotes = async (
  client: GhostClientData,
  pool: Address,
  state: BagState,
  snapshot: NotesSnapshot,
  keys: ScanKeys,
): Promise<Result<BagState, Exclude<ScanBagErrorType, BagStateMismatchError>>> =>
  Result.gen(async function* () {
    const added = yield* addNotes(state, snapshot.notes, keys);
    const root = yield* frontierRoot(added.tree);
    yield* checkRootOfNotes(root, snapshot);
    const recentRoot = yield* Result.await(checkRecentRoot(client, pool, `0x${root}`));
    const tokens = yield* Result.await(knownTokens(client, pool, state.tokens, added.found));
    const notes = yield* Result.all(added.found.map(withToken(tokens)));
    return Result.ok({
      ...state,
      tree: added.tree,
      root: recentRoot,
      channels: added.channels,
      tokens,
      notes: [...state.notes, ...notes],
    });
  });

export const scanBagResult = async (
  client: GhostClientData,
  parameters: ScanBagParameters,
): Promise<Result<ScanBagReturnType, ScanBagErrorType>> =>
  Result.gen(async function* () {
    const indexer = yield* indexerOf(client);
    const pool = yield* ghostPoolAddress(client);
    const start = yield* startState(client, pool, parameters);
    const snapshot = yield* Result.await(getNotes(indexer, start.tree.size));
    const scanned = isBehind(start, snapshot)
      ? start
      : yield* Result.await(scanNewNotes(client, pool, start, snapshot, bagKeys(parameters.bag)));
    return withSpentStatus(scanned, poolSpentNullifiers(client, pool));
  });

export const scanBag: (
  client: GhostClientData,
  parameters: ScanBagParameters,
) => Promise<ScanBagReturnType> = throwOnError(scanBagResult);
