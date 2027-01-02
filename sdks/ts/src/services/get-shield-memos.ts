import { Result } from "better-result";
import { isHex } from "viem";
import type { Hex } from "viem";
import { IndexerUnavailableError } from "../errors/indexer-unavailable-error.ts";
import { InvalidIndexerNotesError } from "../errors/invalid-indexer-notes-error.ts";
import type { ServiceTransport } from "../transports/types.ts";
import { getFromService } from "./get-from-service.ts";
import type { ServiceResponse } from "./get-from-service.ts";

export type QueuedShieldMemos = {
  readonly memos: ReadonlyArray<Hex>;
  readonly next: bigint;
};

export type GetShieldMemosError = IndexerUnavailableError | InvalidIndexerNotesError;

type IndexedShieldMemo = { readonly shieldId: bigint; readonly memo: Hex };

type ShieldMemosPage = {
  readonly memos: ReadonlyArray<IndexedShieldMemo>;
  readonly next: bigint | undefined;
};

const HTTP_OK = 200;
const DECIMAL = /^(0|[1-9][0-9]*)$/;

const isDecimal = (value: unknown): value is string =>
  typeof value === "string" && DECIMAL.test(value);

const toMemo = (value: unknown): IndexedShieldMemo | undefined =>
  typeof value === "object" &&
  value !== null &&
  "shieldId" in value &&
  isDecimal(value.shieldId) &&
  "memo" in value &&
  typeof value.memo === "string" &&
  isHex(value.memo, { strict: true })
    ? { shieldId: BigInt(value.shieldId), memo: value.memo }
    : undefined;

const toPage = (body: unknown): ShieldMemosPage | undefined => {
  if (
    typeof body !== "object" ||
    body === null ||
    !("memos" in body) ||
    !Array.isArray(body.memos) ||
    !("next" in body) ||
    (body.next !== null && !isDecimal(body.next))
  ) {
    return undefined;
  }
  const memos = body.memos.map(toMemo);
  return memos.every((memo) => memo !== undefined)
    ? { memos, next: body.next === null ? undefined : BigInt(body.next) }
    : undefined;
};

const unavailable = (cause: unknown): IndexerUnavailableError =>
  new IndexerUnavailableError({
    message:
      "No indexer gave the memos of the queued shields. Try again later or use another indexer.",
    cause,
  });

const invalidPage = (from: bigint): InvalidIndexerNotesError =>
  new InvalidIndexerNotesError({
    reason: "page",
    message: `The indexer answer for the shield memos from shield ${from} is not a valid page. Use another indexer.`,
  });

const inOrderFrom = (page: ShieldMemosPage, from: bigint): boolean =>
  page.memos.every(
    (memo, at) =>
      memo.shieldId >= from && (at === 0 || memo.shieldId > (page.memos[at - 1]?.shieldId ?? 0n)),
  ) &&
  (page.next === undefined || page.next > (page.memos.at(-1)?.shieldId ?? from - 1n));

const checkPage = (
  from: bigint,
  response: ServiceResponse,
): Result<ShieldMemosPage, GetShieldMemosError> => {
  if (response.status !== HTTP_OK) {
    return Result.err(unavailable(response));
  }
  const page = toPage(response.body);
  return page !== undefined && inOrderFrom(page, from)
    ? Result.ok(page)
    : Result.err(invalidPage(from));
};

const getPage = async (
  indexer: ServiceTransport,
  from: bigint,
): Promise<Result<ShieldMemosPage, GetShieldMemosError>> =>
  (await getFromService(indexer, `/shield-memos?from=${from}`))
    .mapError(unavailable)
    .andThen((response) => checkPage(from, response));

const nextAfter = (page: ShieldMemosPage, from: bigint): bigint =>
  page.next ?? (page.memos.at(-1)?.shieldId ?? from - 1n) + 1n;

export const getShieldMemos = async (
  indexer: ServiceTransport,
  from: bigint,
): Promise<Result<QueuedShieldMemos, GetShieldMemosError>> => {
  const memos: Array<Hex> = [];
  let cursor = from;
  let page = await getPage(indexer, cursor);
  while (page.isOk()) {
    memos.push(...page.value.memos.map((memo) => memo.memo));
    cursor = nextAfter(page.value, cursor);
    if (page.value.next === undefined) {
      return Result.ok({ memos, next: cursor });
    }
    page = await getPage(indexer, cursor);
  }
  return Result.err(page.error);
};
