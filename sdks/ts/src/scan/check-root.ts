import { Result } from "better-result";
import type { Hex } from "viem";
import type { Address } from "../chains/types.ts";
import type { GhostClientData } from "../client/create-ghost-client.ts";
import { InvalidIndexerNotesError } from "../errors/invalid-indexer-notes-error.ts";
import type { ChainError } from "../errors/to-chain-error.ts";
import { isRecentRoot } from "../pool/recent-root.ts";
import type { NotesSnapshot } from "../services/get-notes.ts";

export const checkRootOfNotes = (
  root: string,
  snapshot: NotesSnapshot,
): Result<Hex, InvalidIndexerNotesError> =>
  `0x${root}` === snapshot.root.toLowerCase()
    ? Result.ok(snapshot.root)
    : Result.err(
        new InvalidIndexerNotesError({
          reason: "root",
          message: `The notes of the indexer make the root 0x${root}, but the indexer says the root is ${snapshot.root}. Use another indexer.`,
        }),
      );

export const checkRecentRoot = async (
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
            message: `The root ${root} of the indexer notes is not one of the recent roots of the Pool ${pool}. The indexer or the RPC can be behind; try again, or use another indexer.`,
          }),
        ),
  );
