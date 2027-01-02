import { noteTree, noteTreePath, noteTreeRoot } from "@ghostbags/crypto";
import type { CryptoNotLoadedError, MerklePath, NoteTree } from "@ghostbags/crypto";
import { Result } from "better-result";
import type { Hex } from "viem";
import type { BagNote } from "../bag/bag-state.ts";
import type { Address } from "../chains/types.ts";
import type { GhostClientData } from "../client/create-ghost-client.ts";
import type { IndexerUnavailableError } from "../errors/indexer-unavailable-error.ts";
import { InvalidIndexerNotesError } from "../errors/invalid-indexer-notes-error.ts";
import type { ChainError } from "../errors/to-chain-error.ts";
import { checkRecentRoot, checkRootOfNotes } from "../scan/check-root.ts";
import { getNotes } from "../services/get-notes.ts";
import type { NotesSnapshot } from "../services/get-notes.ts";
import type { ServiceTransport } from "../transports/types.ts";

export type SendInput = {
  readonly note: BagNote;
  readonly path: MerklePath;
};

export type SpendPaths = {
  readonly root: Hex;
  readonly inputs: ReadonlyArray<SendInput>;
};

export type SpendPathsError =
  | ChainError
  | CryptoNotLoadedError
  | IndexerUnavailableError
  | InvalidIndexerNotesError;

const badLeaves = (message: string): InvalidIndexerNotesError =>
  new InvalidIndexerNotesError({ reason: "page", message: `${message} Use another indexer.` });

const treeOf = (snapshot: NotesSnapshot): Result<NoteTree, SpendPathsError> =>
  noteTree(snapshot.notes.map((note) => note.commitment.slice(2))).mapError((error) =>
    error._tag === "CryptoNotLoadedError"
      ? error
      : badLeaves(`The indexer gave a note commitment that cannot be a leaf: ${error.message}`),
  );

const inputOf =
  (tree: NoteTree, snapshot: NotesSnapshot) =>
  (note: BagNote): Result<SendInput, SpendPathsError> => {
    const leaf = snapshot.notes[note.leafIndex];
    if (leaf === undefined || leaf.commitment.toLowerCase() !== note.commitment.toLowerCase()) {
      return Result.err(
        badLeaves(
          `The indexer has another commitment at leaf ${note.leafIndex} than the Bag note.`,
        ),
      );
    }
    return noteTreePath(tree, note.leafIndex)
      .map((path) => ({ note, path }))
      .mapError((error) =>
        error._tag === "CryptoNotLoadedError" ? error : badLeaves(error.message),
      );
  };

export const spendPaths = async (
  client: GhostClientData,
  indexer: ServiceTransport,
  pool: Address,
  notes: ReadonlyArray<BagNote>,
): Promise<Result<SpendPaths, SpendPathsError>> =>
  Result.gen(async function* () {
    const snapshot = yield* Result.await(getNotes(indexer, 0));
    const tree = yield* treeOf(snapshot);
    const root = yield* noteTreeRoot(tree);
    yield* checkRootOfNotes(root, snapshot);
    const recent = yield* Result.await(checkRecentRoot(client, pool, `0x${root}`));
    const inputs = yield* Result.all(notes.map(inputOf(tree, snapshot)));
    return Result.ok({ root: recent, inputs });
  });
