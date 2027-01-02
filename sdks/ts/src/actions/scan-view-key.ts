import { decodeViewKey } from "@ghostbags/crypto";
import type { CryptoNotLoadedError, InvalidViewKeyError, ViewKey } from "@ghostbags/crypto";
import { Result } from "better-result";
import type { Hex } from "viem";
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
import { ViewKeyMismatchError } from "../errors/view-key-mismatch-error.ts";
import { poolSpentNullifiers } from "../pool/spent-nullifiers.ts";
import type { SpentNullifiers } from "../pool/spent-nullifiers.ts";
import { emptyScanState } from "../scan/empty-scan-state.ts";
import { scanNotes } from "../scan/scan-notes.ts";
import type { TokenNote, TokenSentNote } from "../scan/scan-notes.ts";
import { indexerOf } from "../services/indexer-of.ts";
import { throwOnError } from "../shell/throw-on-error.ts";
import type { ReceivedViewNote, SentViewNote, ViewNote, ViewState } from "../view/view-state.ts";

export type ScanViewKeyParameters = {
  readonly viewKey: string;
  readonly state?: ViewState;
};

export type ScanViewKeyReturnType = ViewState;

export type ScanViewKeyErrorType =
  | BagStateMismatchError
  | ChainError
  | ContractNotDeployedError
  | CryptoNotLoadedError
  | IndexerUnavailableError
  | InvalidIndexerNotesError
  | InvalidViewKeyError
  | ServiceNotConfiguredError
  | UnknownAssetError
  | ViewKeyMismatchError;

type KnownNullifiers = Readonly<Record<string, Hex>>;

const checkChain = (
  viewKey: ViewKey,
  chainId: number,
  pool: Address,
): Result<ViewKey, ViewKeyMismatchError> => {
  if (viewKey.chainId !== chainId) {
    return Result.err(
      new ViewKeyMismatchError({
        field: "chainId",
        message: `The View key is for chain ${viewKey.chainId}, but the client is on chain ${chainId}. Use a client for chain ${viewKey.chainId}.`,
      }),
    );
  }
  return viewKey.pool.toLowerCase() === pool.toLowerCase()
    ? Result.ok(viewKey)
    : Result.err(
        new ViewKeyMismatchError({
          field: "pool",
          message: `The View key is for the Pool ${viewKey.pool}, but the client uses the Pool ${pool}. Use a client for the Pool of the View key.`,
        }),
      );
};

const startState = (
  client: GhostClientData,
  pool: Address,
  viewKey: ViewKey,
  state: ViewState | undefined,
): Result<ViewState, BagStateMismatchError | CryptoNotLoadedError> =>
  state === undefined
    ? emptyScanState(client.chain.id, pool, viewKey.owner, {
        ...viewKey.channels,
        nextOutgoingIndex: 0,
      }).map((empty) => ({ ...empty, notes: [] }))
    : checkBagState(state, {
        chainId: client.chain.id,
        pool,
        owner: viewKey.owner,
        action: "View key scan",
        hint: "Pass the state that scanViewKey gave for this View key, or no state.",
      });

const receivedNote =
  (known: KnownNullifiers) =>
  (note: TokenNote): ReceivedViewNote => ({
    ...note,
    direction: "received",
    spent: known[note.commitment.toLowerCase()] !== undefined ? "unspent" : "unknown",
  });

const sentNote = (note: TokenSentNote): SentViewNote => ({
  ...note,
  direction: "sent",
  spent: "unknown",
});

const nullifierToCheck = (known: KnownNullifiers, note: ViewNote): Hex | undefined =>
  note.direction === "received" && note.spent === "unspent"
    ? known[note.commitment.toLowerCase()]
    : undefined;

const withSpentStatus = async (
  state: ViewState,
  known: KnownNullifiers,
  spentNullifiers: SpentNullifiers,
): Promise<Result<ViewState, ChainError>> => {
  const nullifiers = state.notes.flatMap((note) => nullifierToCheck(known, note) ?? []);
  if (nullifiers.length === 0) {
    return Result.ok(state);
  }
  return (await spentNullifiers(nullifiers)).map((flags) => {
    const spent = new Set(nullifiers.filter((_, at) => flags[at] === true));
    return {
      ...state,
      notes: state.notes.map((note): ViewNote => {
        const nullifier = nullifierToCheck(known, note);
        return note.direction === "received" && nullifier !== undefined && spent.has(nullifier)
          ? { ...note, spent: "spent" }
          : note;
      }),
    };
  });
};

const byLeafIndex = (left: ViewNote, right: ViewNote): number => left.leafIndex - right.leafIndex;

const scan = async (
  client: GhostClientData,
  parameters: ScanViewKeyParameters,
): Promise<Result<ScanViewKeyReturnType, ScanViewKeyErrorType>> =>
  Result.gen(async function* () {
    const viewKey = yield* decodeViewKey(parameters.viewKey);
    const indexer = yield* indexerOf(client);
    const pool = yield* ghostPoolAddress(client);
    yield* checkChain(viewKey, client.chain.id, pool);
    const start = yield* startState(client, pool, viewKey, parameters.state);
    const scanned = yield* Result.await(
      scanNotes(client, indexer, pool, start, {
        owner: viewKey.owner,
        selfChannel: viewKey.selfChannel,
      }),
    );
    const known: KnownNullifiers = Object.fromEntries(
      viewKey.notes.map((note) => [note.commitment.toLowerCase(), note.nullifier]),
    );
    const found = [...scanned.found.map(receivedNote(known)), ...scanned.sent.map(sentNote)];
    const state: ViewState = {
      ...start,
      tree: scanned.tree,
      root: scanned.root,
      channels: scanned.channels,
      tokens: scanned.tokens,
      notes: [...start.notes, ...found].toSorted(byLeafIndex),
    };
    return withSpentStatus(state, known, poolSpentNullifiers(client, pool));
  });

export const scanViewKey: (
  client: GhostClientData,
  parameters: ScanViewKeyParameters,
) => Promise<ScanViewKeyReturnType> = throwOnError(scan);
