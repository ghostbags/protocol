import { Result } from "better-result";
import { isHex } from "viem";
import type { Hex } from "viem";
import { IndexerUnavailableError } from "../errors/indexer-unavailable-error.ts";
import { InvalidIndexerNotesError } from "../errors/invalid-indexer-notes-error.ts";
import type { ServiceTransport } from "../transports/types.ts";
import { getFromService } from "./get-from-service.ts";
import type { ServiceResponse } from "./get-from-service.ts";

export type IndexedNote = {
  readonly leafIndex: number;
  readonly commitment: Hex;
  readonly memo: Hex;
  readonly blockNumber: bigint;
  readonly transactionHash: Hex;
};

export type NotesSnapshot = {
  readonly from: number;
  readonly noteCount: number;
  readonly root: Hex;
  readonly notes: ReadonlyArray<IndexedNote>;
};

type NotesPage = NotesSnapshot & { readonly next: number | null };

export type GetNotesError = IndexerUnavailableError | InvalidIndexerNotesError;

const HTTP_OK = 200;

const isLeafIndex = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

const isBlockNumber = (value: unknown): value is string =>
  typeof value === "string" && /^(0|[1-9][0-9]*)$/.test(value);

const isBytes = (value: unknown): value is Hex =>
  typeof value === "string" && isHex(value, { strict: true });

const toNote = (value: unknown): IndexedNote | undefined =>
  typeof value === "object" &&
  value !== null &&
  "leafIndex" in value &&
  isLeafIndex(value.leafIndex) &&
  "commitment" in value &&
  isBytes(value.commitment) &&
  "memo" in value &&
  isBytes(value.memo) &&
  "blockNumber" in value &&
  isBlockNumber(value.blockNumber) &&
  "transactionHash" in value &&
  isBytes(value.transactionHash)
    ? {
        leafIndex: value.leafIndex,
        commitment: value.commitment,
        memo: value.memo,
        blockNumber: BigInt(value.blockNumber),
        transactionHash: value.transactionHash,
      }
    : undefined;

const toNotes = (value: unknown): ReadonlyArray<IndexedNote> | undefined => {
  if (!Array.isArray(value)) {
    return undefined;
  }
  const notes = value.map(toNote);
  return notes.every((note) => note !== undefined) ? notes : undefined;
};

const toPage = (body: unknown): NotesPage | undefined => {
  if (
    typeof body !== "object" ||
    body === null ||
    !("from" in body && isLeafIndex(body.from)) ||
    !("noteCount" in body && isLeafIndex(body.noteCount)) ||
    !("root" in body && isBytes(body.root)) ||
    !("next" in body && (body.next === null || isLeafIndex(body.next))) ||
    !("notes" in body)
  ) {
    return undefined;
  }
  const notes = toNotes(body.notes);
  return notes === undefined
    ? undefined
    : { from: body.from, noteCount: body.noteCount, root: body.root, next: body.next, notes };
};

const invalidPage = (from: number, problem: string): InvalidIndexerNotesError =>
  new InvalidIndexerNotesError({
    reason: "page",
    message: `The indexer answer for the notes from leaf ${from} is not a valid page: ${problem}. Use another indexer.`,
  });

const unavailable = (cause: unknown): IndexerUnavailableError =>
  new IndexerUnavailableError({
    message: "No indexer gave the notes of the Pool. Try again later or use another indexer.",
    cause,
  });

const hasLeavesInOrder = (page: NotesPage, from: number): boolean =>
  page.from === from && page.notes.every((note, at) => note.leafIndex === from + at);

const hasNextAfterNotes = (page: NotesPage): boolean =>
  page.next === null
    ? page.from + page.notes.length === page.noteCount ||
      (page.noteCount < page.from && page.notes.length === 0)
    : page.notes.length > 0 && page.next === page.from + page.notes.length;

const checkPage = (from: number, response: ServiceResponse): Result<NotesPage, GetNotesError> => {
  if (response.status !== HTTP_OK) {
    return Result.err(unavailable(response));
  }
  const page = toPage(response.body);
  if (page === undefined) {
    return Result.err(invalidPage(from, "it does not have the fields of a notes page"));
  }
  if (!hasLeavesInOrder(page, from)) {
    return Result.err(invalidPage(from, "its notes do not start at that leaf, in leaf order"));
  }
  return hasNextAfterNotes(page)
    ? Result.ok(page)
    : Result.err(invalidPage(from, "its next leaf does not follow its notes"));
};

const getPage = async (
  indexer: ServiceTransport,
  from: number,
): Promise<Result<NotesPage, GetNotesError>> =>
  (await getFromService(indexer, `/notes?from=${from}`))
    .mapError(unavailable)
    .andThen((response) => checkPage(from, response));

export const getNotes = async (
  indexer: ServiceTransport,
  from: number,
): Promise<Result<NotesSnapshot, GetNotesError>> => {
  const notes: Array<IndexedNote> = [];
  let page = await getPage(indexer, from);
  while (page.isOk() && page.value.next !== null) {
    notes.push(...page.value.notes);
    page = await getPage(indexer, page.value.next);
  }
  return page.map((last) => ({
    from,
    noteCount: last.noteCount,
    root: last.root,
    notes: [...notes, ...last.notes],
  }));
};
