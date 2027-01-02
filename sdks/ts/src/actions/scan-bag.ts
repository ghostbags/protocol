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
import type { BagNote, BagState } from "../bag/bag-state.ts";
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
import type { UnknownAssetError } from "../errors/unknown-asset-error.ts";
import { poolSpentNullifiers } from "../pool/spent-nullifiers.ts";
import type { SpentNullifiers } from "../pool/spent-nullifiers.ts";
import type { ScanKeys } from "../scan/add-notes.ts";
import { scanNotes } from "../scan/scan-notes.ts";
import type { TokenNote } from "../scan/scan-notes.ts";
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

const withNullifier =
  (bag: Bag) =>
  (note: TokenNote): Result<BagNote, CryptoNotLoadedError> =>
    noteNullifier(note.commitment.slice(2), bag.spendingKey).map((nullifier) => ({
      ...note,
      nullifier: `0x${nullifier}`,
      spent: false,
    }));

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

export const scanBagResult = async (
  client: GhostClientData,
  parameters: ScanBagParameters,
): Promise<Result<ScanBagReturnType, ScanBagErrorType>> =>
  Result.gen(async function* () {
    const indexer = yield* indexerOf(client);
    const pool = yield* ghostPoolAddress(client);
    const start = yield* startState(client, pool, parameters);
    const scanned = yield* Result.await(
      scanNotes(client, indexer, pool, start, bagKeys(parameters.bag)),
    );
    const notes = yield* Result.all(scanned.found.map(withNullifier(parameters.bag)));
    const state: BagState = {
      ...start,
      tree: scanned.tree,
      root: scanned.root,
      channels: scanned.channels,
      tokens: scanned.tokens,
      notes: [...start.notes, ...notes],
    };
    return withSpentStatus(state, poolSpentNullifiers(client, pool));
  });

export const scanBag: (
  client: GhostClientData,
  parameters: ScanBagParameters,
) => Promise<ScanBagReturnType> = throwOnError(scanBagResult);
