import type { Hex } from "viem";
import { toEventSelector } from "viem";
import { describe, expect, it } from "vite-plus/test";
import {
  addShieldMemoLogs,
  createIndexerApp,
  EMPTY_BUNDLE_INDEX,
  EMPTY_SHIELD_MEMO_INDEX,
  SHIELD_MEMOS_PAGE_SIZE,
  SHIELD_QUEUED_EVENT,
} from "../src/index.ts";
import type { ShieldMemoIndex, ShieldMemoLog } from "../src/index.ts";

const TX_HASH: Hex = `0x${"ab".repeat(32)}`;

const memoOf = (shieldId: number): Hex =>
  `0x11${(shieldId % 256).toString(16).padStart(2, "0").repeat(100)}`;

const queuedLog = (shieldId: number, blockNumber = BigInt(100 + shieldId)): ShieldMemoLog => ({
  shieldId: BigInt(shieldId),
  memo: memoOf(shieldId),
  blockNumber,
  transactionHash: TX_HASH,
});

const wireMemo = (shieldId: number) => ({
  shieldId: String(shieldId),
  memo: memoOf(shieldId),
  blockNumber: String(100 + shieldId),
  transactionHash: TX_HASH,
});

const THREE = addShieldMemoLogs(
  EMPTY_SHIELD_MEMO_INDEX,
  [1, 2, 3].map((id) => queuedLog(id)),
);

const getJson = async (
  shieldMemos: (() => ShieldMemoIndex | undefined) | undefined,
  path: string,
): Promise<{ status: number; body: unknown }> => {
  const app = createIndexerApp({
    bundles: () => EMPTY_BUNDLE_INDEX,
    directoryBlock: () => undefined,
    notes: () => undefined,
    poolBlock: () => undefined,
    ...(shieldMemos === undefined ? null : { shieldMemos }),
  });
  const response = await app.request(path);
  return { status: response.status, body: await response.json() };
};

describe("the shield memo index", () => {
  it("reads the ShieldQueued event of the Pool", () => {
    expect(toEventSelector(SHIELD_QUEUED_EVENT)).toBe(
      toEventSelector(
        "ShieldQueued(uint256,address,address,uint256,uint256,(uint32,uint16,uint16,uint256,uint256,uint256),bytes,bytes)",
      ),
    );
  });

  it("keeps each shield once, in shield id order, when a log comes again", () => {
    const again = addShieldMemoLogs(THREE, [queuedLog(2, 200n), queuedLog(4)]);

    expect(again.memos.map((memo) => memo.shieldId)).toStrictEqual([1n, 2n, 3n, 4n]);
    expect(again.memos[1]?.blockNumber).toBe(102n);
  });
});

describe("GET /shield-memos", () => {
  it("serves the memo of every queued shield from a shield id", async () => {
    const { status, body } = await getJson(() => THREE, "/shield-memos?from=2");

    expect(status).toBe(200);
    expect(body).toStrictEqual({
      from: "2",
      shieldCount: "3",
      next: null,
      memos: [wireMemo(2), wireMemo(3)],
    });
  });

  it("starts at shield 1 when the request has no from", async () => {
    const { body } = await getJson(() => THREE, "/shield-memos");

    expect(body).toMatchObject({ from: "1", memos: [wireMemo(1), wireMemo(2), wireMemo(3)] });
  });

  it("serves an empty page after the last shield", async () => {
    const { status, body } = await getJson(() => THREE, "/shield-memos?from=4");

    expect(status).toBe(200);
    expect(body).toStrictEqual({ from: "4", shieldCount: "3", next: null, memos: [] });
  });

  it("gives the next shield id when there are more memos than one page", async () => {
    const many = addShieldMemoLogs(
      EMPTY_SHIELD_MEMO_INDEX,
      Array.from({ length: SHIELD_MEMOS_PAGE_SIZE + 5 }, (_, at) => queuedLog(at + 1)),
    );

    const { body } = await getJson(() => many, "/shield-memos?from=1");

    expect(body).toMatchObject({ next: String(SHIELD_MEMOS_PAGE_SIZE + 1) });
  });

  it.each(["x", "-1", "1.5", "01"])("refuses the shield id %j with 400", async (from) => {
    const { status, body } = await getJson(() => THREE, `/shield-memos?from=${from}`);

    expect(status).toBe(400);
    expect(body).toMatchObject({ error: "InvalidShieldId" });
  });

  it("answers 503 when the indexer does not follow a Pool", async () => {
    const { status, body } = await getJson(undefined, "/shield-memos");

    expect(status).toBe(503);
    expect(body).toMatchObject({ error: "ShieldMemosNotIndexed" });
  });
});
