import { NOTE_TREE_CAPACITY, noteTreePath } from "@ghostbags/crypto";
import type { MerklePath } from "@ghostbags/crypto";
import { panic, Result, TaggedError } from "better-result";
import type { Context } from "hono";
import { Hono } from "hono";
import type { Hex } from "viem";
import type { NoteIndex, NoteRecord, SyncedNoteIndex } from "./notes.ts";

export const NOTES_PATH = "/notes";
export const PATH_PATH = "/path/:leaf";
export const NOTES_PAGE_SIZE = 1000;

export type WireNote = {
  readonly leafIndex: number;
  readonly commitment: Hex;
  readonly memo: Hex;
  readonly blockNumber: string;
  readonly transactionHash: Hex;
};

export type WireNotesPage = {
  readonly from: number;
  readonly noteCount: number;
  readonly root: Hex;
  readonly next: number | null;
  readonly notes: ReadonlyArray<WireNote>;
};

export type WirePathStep = {
  readonly sibling: Hex;
  readonly right: boolean;
};

export type WireNotePath = {
  readonly leafIndex: number;
  readonly commitment: Hex;
  readonly noteCount: number;
  readonly root: Hex;
  readonly path: ReadonlyArray<WirePathStep>;
};

export type NotesRouteDeps = {
  readonly notes: () => NoteIndex | undefined;
};

export class InvalidLeafIndexError extends TaggedError("InvalidLeafIndexError")<{
  value: string;
  message: string;
}> {}

export class LeafNotFoundError extends TaggedError("LeafNotFoundError")<{
  leafIndex: number;
  noteCount: number;
  message: string;
}> {}

const DECIMAL_PATTERN = /^(?:0|[1-9][0-9]*)$/;

export const parseLeafIndex = (value: string): Result<number, InvalidLeafIndexError> => {
  const parsed = DECIMAL_PATTERN.test(value) ? Number(value) : Number.NaN;
  return Number.isSafeInteger(parsed) && parsed < NOTE_TREE_CAPACITY
    ? Result.ok(parsed)
    : Result.err(
        new InvalidLeafIndexError({
          value,
          message: `A leaf index must be a whole number from 0 to ${NOTE_TREE_CAPACITY - 1}.`,
        }),
      );
};

export const encodeNote = (note: NoteRecord): WireNote => ({
  leafIndex: note.leafIndex,
  commitment: note.commitment,
  memo: note.memo,
  blockNumber: note.blockNumber.toString(),
  transactionHash: note.transactionHash,
});

export const notesPage = (index: SyncedNoteIndex, from: number): WireNotesPage => {
  const page = index.notes.slice(from, from + NOTES_PAGE_SIZE);
  const end = from + page.length;
  return {
    from,
    noteCount: index.notes.length,
    root: index.root,
    next: end < index.notes.length ? end : null,
    notes: page.map(encodeNote),
  };
};

const encodePath = (path: MerklePath): ReadonlyArray<WirePathStep> =>
  path.map((step) => ({ sibling: `0x${step.sibling}`, right: step.right }));

export const notePath = (
  index: SyncedNoteIndex,
  leafIndex: number,
): Result<WireNotePath, LeafNotFoundError> => {
  const note = index.notes[leafIndex];
  if (note === undefined) {
    return Result.err(
      new LeafNotFoundError({
        leafIndex,
        noteCount: index.notes.length,
        message: `The note tree has ${index.notes.length} leaves, so it has no leaf ${leafIndex}.`,
      }),
    );
  }
  return noteTreePath(index.tree, leafIndex).match({
    ok: (path) =>
      Result.ok({
        leafIndex,
        commitment: note.commitment,
        noteCount: index.notes.length,
        root: index.root,
        path: encodePath(path),
      }),
    err: (error) => panic("The indexer has a note that is not in its note tree.", error),
  });
};

type JsonContext = Readonly<Pick<Context, "json">>;

const withSyncedNotes = (
  c: JsonContext,
  deps: NotesRouteDeps,
  serve: (index: SyncedNoteIndex) => Response,
): Response => {
  const index = deps.notes();
  if (index === undefined) {
    return c.json(
      { error: "NotesNotIndexed", message: "This indexer does not follow a Pool." },
      503,
    );
  }
  switch (index.status) {
    case "synced":
      return serve(index);
    case "diverged":
      return c.json(
        {
          error: "NotesOutOfSync",
          message: index.divergence.message,
          reason: index.divergence.reason,
          blockNumber: index.divergence.blockNumber.toString(),
        },
        503,
      );
    default: {
      const unknown: never = index;
      return unknown;
    }
  }
};

const invalidLeafIndex = (c: JsonContext, message: string): Response =>
  c.json({ error: "InvalidLeafIndex", message }, 400);

export const notesRoutes = (deps: NotesRouteDeps) =>
  new Hono()
    .get(NOTES_PATH, (c) =>
      withSyncedNotes(c, deps, (index) =>
        parseLeafIndex(c.req.query("from") ?? "0").match<Response>({
          ok: (from) => c.json(notesPage(index, from)),
          err: (error) => invalidLeafIndex(c, error.message),
        }),
      ),
    )
    .get(PATH_PATH, (c) =>
      withSyncedNotes(c, deps, (index) =>
        parseLeafIndex(c.req.param("leaf"))
          .andThen((leafIndex) => notePath(index, leafIndex))
          .match<Response>({
            ok: (path) => c.json(path),
            err: (error) =>
              error.match({
                InvalidLeafIndexError: ({ message }) => invalidLeafIndex(c, message),
                LeafNotFoundError: ({ message, noteCount }) =>
                  c.json({ error: "LeafNotFound", message, noteCount }, 404),
              }),
          }),
      ),
    );
