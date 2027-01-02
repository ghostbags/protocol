import type { Hex } from "viem";

export type ShieldMemoLog = {
  readonly shieldId: bigint;
  readonly memo: Hex;
  readonly blockNumber: bigint;
  readonly transactionHash: Hex;
};

export type ShieldMemoRecord = ShieldMemoLog;

export type ShieldMemoIndex = {
  readonly memos: ReadonlyArray<ShieldMemoRecord>;
};

export const EMPTY_SHIELD_MEMO_INDEX: ShieldMemoIndex = { memos: [] };

const lastShieldId = (index: ShieldMemoIndex): bigint => index.memos.at(-1)?.shieldId ?? 0n;

const addLog = (index: ShieldMemoIndex, log: ShieldMemoLog): ShieldMemoIndex =>
  log.shieldId <= lastShieldId(index) ? index : { memos: [...index.memos, log] };

export const addShieldMemoLogs = (
  index: ShieldMemoIndex,
  logs: ReadonlyArray<ShieldMemoLog>,
): ShieldMemoIndex =>
  logs.toSorted((a, b) => (a.shieldId < b.shieldId ? -1 : 1)).reduce(addLog, index);
