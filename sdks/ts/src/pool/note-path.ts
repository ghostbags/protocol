import { noteTree, noteTreePath, noteTreeRoot } from "@ghostbags/crypto";
import type { CryptoNotLoadedError, MerklePath, NoteTree } from "@ghostbags/crypto";
import { Result } from "better-result";
import type { Hex } from "viem";
import type { BagNote } from "../bag/bag-state.ts";
import type { Address } from "../chains/types.ts";
import type { GhostClientData } from "../client/create-ghost-client.ts";
import { InvalidIndexerNotesError } from "../errors/invalid-indexer-notes-error.ts";
import { NoteNotInTreeError } from "../errors/note-not-in-tree-error.ts";
import type { ChainError } from "../errors/to-chain-error.ts";
import { getNotes } from "../services/get-notes.ts";
import type { GetNotesError, NotesSnapshot } from "../services/get-notes.ts";
import type { ServiceTransport } from "../transports/types.ts";
import { isRecentRoot } from "./recent-root.ts";

export type NotePath = {
  readonly root: Hex;
  readonly path: MerklePath;
};

export type NotePathError =
  | ChainError
  | CryptoNotLoadedError
  | GetNotesError
  | InvalidIndexerNotesError
  | NoteNotInTreeError;

const treeOf = (
  snapshot: NotesSnapshot,
): Result<NoteTree, CryptoNotLoadedError | InvalidIndexerNotesError> =>
  noteTree(snapshot.notes.map((note) => note.commitment.slice(2))).mapError((error) =>
    error._tag === "CryptoNotLoadedError"
      ? error
      : new InvalidIndexerNotesError({
          reason: "page",
          message: `The indexer gave a note commitment that cannot be a leaf of the note tree: ${error.message} Use another indexer.`,
        }),
  );

const checkRoot = (root: string, snapshot: NotesSnapshot): Result<Hex, InvalidIndexerNotesError> =>
  `0x${root}` === snapshot.root.toLowerCase()
    ? Result.ok(snapshot.root)
    : Result.err(
        new InvalidIndexerNotesError({
          reason: "root",
          message: `The notes of the indexer make the root 0x${root}, but the indexer says the root is ${snapshot.root}. Use another indexer.`,
        }),
      );

const checkRecent = async (
  client: GhostClientData,
  pool: Address,
  root: Hex,
): Promise<Result<Hex, ChainError | InvalidIndexerNotesError>> =>
  (await isRecentRoot(client, pool, root)).andThen((recent) =>
    recent
      ? Result.ok(root)
      : Result.err(
          new InvalidIndexerNotesError({
            reason: "unknown-root",
            message: `The root ${root} of the indexer is not a recent root of the Pool. Use another indexer or try again later.`,
          }),
        ),
  );

const checkLeaf = (snapshot: NotesSnapshot, note: BagNote): Result<BagNote, NoteNotInTreeError> =>
  snapshot.notes[note.leafIndex]?.commitment.toLowerCase() === note.commitment.toLowerCase()
    ? Result.ok(note)
    : Result.err(
        new NoteNotInTreeError({
          leafIndex: note.leafIndex,
          message: `The indexer has no note ${note.commitment} at leaf ${note.leafIndex}. Scan the Bag again, then try again.`,
        }),
      );

export const notePath = (
  client: GhostClientData,
  indexer: ServiceTransport,
  pool: Address,
  note: BagNote,
): Promise<Result<NotePath, NotePathError>> =>
  Result.gen(async function* () {
    const snapshot = yield* Result.await(getNotes(indexer, 0));
    yield* checkLeaf(snapshot, note);
    const tree = yield* treeOf(snapshot);
    const root = yield* checkRoot(yield* noteTreeRoot(tree), snapshot);
    yield* Result.await(checkRecent(client, pool, root));
    const path = yield* noteTreePath(tree, note.leafIndex).mapError((error) =>
      error._tag === "CryptoNotLoadedError"
        ? error
        : new NoteNotInTreeError({ leafIndex: note.leafIndex, message: error.message }),
    );
    return Result.ok({ root, path });
  });
