import { frontierRoot } from "@ghostbags/crypto";
import type { CryptoNotLoadedError, NoteFrontier } from "@ghostbags/crypto";
import { Result } from "better-result";
import type { Hex } from "viem";
import type { BagChannels, BagState, TokenAsset } from "../bag/bag-state.ts";
import type { Address } from "../chains/types.ts";
import type { GhostClientData } from "../client/create-ghost-client.ts";
import type { IndexerUnavailableError } from "../errors/indexer-unavailable-error.ts";
import type { InvalidIndexerNotesError } from "../errors/invalid-indexer-notes-error.ts";
import type { ChainError } from "../errors/to-chain-error.ts";
import { UnknownAssetError } from "../errors/unknown-asset-error.ts";
import { tokenAssets } from "../pool/token-assets.ts";
import { getNotes } from "../services/get-notes.ts";
import type { NotesSnapshot } from "../services/get-notes.ts";
import type { ServiceTransport } from "../transports/types.ts";
import { addNotes } from "./add-notes.ts";
import type { FoundNote, FoundSentNote, ScanKeys, ScanPosition } from "./add-notes.ts";
import { checkRecentRoot, checkRootOfNotes } from "./check-root.ts";

export type ScanStart = ScanPosition & Pick<BagState, "root" | "tokens">;

export type TokenNote = FoundNote & { readonly token: Address };

export type TokenSentNote = FoundSentNote & { readonly token: Address };

export type ScannedNotes = {
  readonly tree: NoteFrontier;
  readonly root: Hex;
  readonly channels: BagChannels;
  readonly tokens: ReadonlyArray<TokenAsset>;
  readonly found: ReadonlyArray<TokenNote>;
  readonly sent: ReadonlyArray<TokenSentNote>;
};

export type ScanNotesError =
  | ChainError
  | CryptoNotLoadedError
  | IndexerUnavailableError
  | InvalidIndexerNotesError
  | UnknownAssetError;

const isBehind = (start: ScanStart, snapshot: NotesSnapshot): boolean =>
  snapshot.noteCount < start.tree.size;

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
  <Note extends FoundNote>(
    note: Note,
  ): Result<Note & { readonly token: Address }, UnknownAssetError> => {
    const token = tokens.find((known) => known.asset === note.asset)?.token;
    return token === undefined
      ? Result.err(
          new UnknownAssetError({
            asset: note.asset,
            message: `A note of the Bag has asset ${note.asset}, but the pool settings have no token with that asset.`,
          }),
        )
      : Result.ok({ ...note, token });
  };

const unchanged = (start: ScanStart): ScannedNotes => ({
  tree: start.tree,
  root: start.root,
  channels: start.channels,
  tokens: start.tokens,
  found: [],
  sent: [],
});

const scanSnapshot = async (
  client: GhostClientData,
  pool: Address,
  start: ScanStart,
  snapshot: NotesSnapshot,
  keys: ScanKeys,
): Promise<Result<ScannedNotes, ScanNotesError>> =>
  Result.gen(async function* () {
    const added = yield* addNotes(start, snapshot.notes, keys);
    const root = yield* frontierRoot(added.tree);
    yield* checkRootOfNotes(root, snapshot);
    const recentRoot = yield* Result.await(checkRecentRoot(client, pool, `0x${root}`));
    const tokens = yield* Result.await(
      knownTokens(client, pool, start.tokens, [...added.found, ...added.sent]),
    );
    const found = yield* Result.all(added.found.map(withToken(tokens)));
    const sent = yield* Result.all(added.sent.map(withToken(tokens)));
    return Result.ok({
      tree: added.tree,
      root: recentRoot,
      channels: added.channels,
      tokens,
      found,
      sent,
    });
  });

export const scanNotes = async (
  client: GhostClientData,
  indexer: ServiceTransport,
  pool: Address,
  start: ScanStart,
  keys: ScanKeys,
): Promise<Result<ScannedNotes, ScanNotesError>> =>
  (await getNotes(indexer, start.tree.size)).andThenAsync((snapshot) =>
    isBehind(start, snapshot)
      ? Promise.resolve(Result.ok(unchanged(start)))
      : scanSnapshot(client, pool, start, snapshot, keys),
  );
