import { Result, TaggedError } from "better-result";
import { Hono } from "hono";
import type { Hex } from "viem";
import type { ShieldMemoIndex, ShieldMemoRecord } from "./shield-memos.ts";

export const SHIELD_MEMOS_PATH = "/shield-memos";
export const SHIELD_MEMOS_PAGE_SIZE = 1000;

export type WireShieldMemo = {
  readonly shieldId: string;
  readonly memo: Hex;
  readonly blockNumber: string;
  readonly transactionHash: Hex;
};

export type WireShieldMemosPage = {
  readonly from: string;
  readonly shieldCount: string;
  readonly next: string | null;
  readonly memos: ReadonlyArray<WireShieldMemo>;
};

export type ShieldMemosRouteDeps = {
  readonly shieldMemos?: () => ShieldMemoIndex | undefined;
};

export class InvalidShieldMemosFromError extends TaggedError("InvalidShieldMemosFromError")<{
  value: string;
  message: string;
}> {}

const DECIMAL_PATTERN = /^(?:0|[1-9][0-9]*)$/;

export const parseShieldMemosFrom = (value: string): Result<bigint, InvalidShieldMemosFromError> =>
  DECIMAL_PATTERN.test(value)
    ? Result.ok(BigInt(value))
    : Result.err(
        new InvalidShieldMemosFromError({
          value,
          message: "A shield id must be a whole number with no leading zeros.",
        }),
      );

const encodeMemo = (record: ShieldMemoRecord): WireShieldMemo => ({
  shieldId: record.shieldId.toString(),
  memo: record.memo,
  blockNumber: record.blockNumber.toString(),
  transactionHash: record.transactionHash,
});

export const shieldMemosPage = (index: ShieldMemoIndex, from: bigint): WireShieldMemosPage => {
  const start = index.memos.findIndex((record) => record.shieldId >= from);
  const first = start === -1 ? index.memos.length : start;
  const page = index.memos.slice(first, first + SHIELD_MEMOS_PAGE_SIZE);
  const after = index.memos[first + page.length];
  return {
    from: from.toString(),
    shieldCount: (index.memos.at(-1)?.shieldId ?? 0n).toString(),
    next: after === undefined ? null : after.shieldId.toString(),
    memos: page.map(encodeMemo),
  };
};

export const shieldMemosRoutes = (deps: ShieldMemosRouteDeps) =>
  new Hono().get(SHIELD_MEMOS_PATH, (c) => {
    const index = deps.shieldMemos?.();
    if (index === undefined) {
      return c.json(
        { error: "ShieldMemosNotIndexed", message: "This indexer does not follow a Pool." },
        503,
      );
    }
    return parseShieldMemosFrom(c.req.query("from") ?? "1").match<Response>({
      ok: (from) => c.json(shieldMemosPage(index, from)),
      err: (error) => c.json({ error: "InvalidShieldId", message: error.message }, 400),
    });
  });
