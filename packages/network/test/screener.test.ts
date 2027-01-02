import { screeningDigest } from "@ghostbags/crypto";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import type { Hex } from "viem";
import { decodeAbiParameters, hexToBytes } from "viem";
import { describe, expect, it } from "vite-plus/test";
import { batchSigner, createScreener, screenerKeyFromSeed, withDenyList } from "../src/index.ts";
import type { SanctionsList, ScreeningOutcome } from "../src/index.ts";
import { CLEAN, fakeScreeningPool, LISTED } from "./fake-screening-pool.ts";

const CHAIN_ID = 1952n;
const POOL = "0x5eed00000000000000000000000000000000b001";
const KEY = screenerKeyFromSeed(new Uint8Array(32).fill(0x21));
const LIST = withDenyList({ addresses: [] }, [LISTED]);

const setup = (list: () => SanctionsList | undefined = () => LIST, maxBatch = 50) => {
  const pool = fakeScreeningPool();
  const outcomes: Array<ScreeningOutcome> = [];
  const screener = createScreener({
    pool,
    send: pool.send,
    sign: batchSigner({ key: KEY, chainId: CHAIN_ID, pool: POOL }),
    list,
    maxBatch,
    onOutcome: (outcome) => {
      outcomes.push(outcome);
    },
  });
  return { pool, screener, outcomes };
};

const signatureParts = (signature: Hex) => {
  const [publicKey, mlDsaSignature] = decodeAbiParameters(
    [{ type: "bytes" }, { type: "bytes" }],
    signature,
  );
  return { publicKey, mlDsaSignature };
};

const signsBatch = (
  signature: Hex,
  decision: "approve" | "reject",
  shieldIds: ReadonlyArray<bigint>,
): boolean => {
  const { publicKey, mlDsaSignature } = signatureParts(signature);
  const digest = screeningDigest({ chainId: CHAIN_ID, pool: POOL, decision, shieldIds });
  return (
    digest.isOk() &&
    ml_dsa65.verify(hexToBytes(mlDsaSignature), hexToBytes(digest.value), hexToBytes(publicKey))
  );
};

describe("the screener", () => {
  it("approves the queued shields of clean depositors with one signature for the batch", async () => {
    const { pool, screener } = setup();
    pool.add(CLEAN);
    pool.add(CLEAN);
    pool.add(CLEAN);
    await screener.round();
    const sent = pool.sent();
    expect(sent.map(({ decision, shieldIds }) => ({ decision, shieldIds }))).toEqual([
      { decision: "approve", shieldIds: [1n, 2n, 3n] },
    ]);
    const [batch] = sent;
    expect(batch !== undefined && signsBatch(batch.signature, "approve", [1n, 2n, 3n])).toBe(true);
    expect(signatureParts(batch?.signature ?? "0x").publicKey).toBe(KEY.publicKey);
  });

  it("rejects the shields of listed depositors and approves the others", async () => {
    const { pool, screener } = setup();
    pool.add(CLEAN);
    pool.add(LISTED);
    await screener.round();
    const sent = pool.sent();
    expect(sent.map(({ decision, shieldIds }) => ({ decision, shieldIds }))).toEqual([
      { decision: "reject", shieldIds: [2n] },
      { decision: "approve", shieldIds: [1n] },
    ]);
    const [reject] = sent;
    expect(reject !== undefined && signsBatch(reject.signature, "reject", [2n])).toBe(true);
  });

  it("records the transaction of each decision", async () => {
    const { pool, screener, outcomes } = setup();
    pool.add(CLEAN);
    await screener.round();
    const [outcome] = outcomes;
    expect(outcome?.status).toBe("sent");
    expect(screener.decision(1n)?.decision).toBe("approve");
    expect(screener.decision(1n)?.txHash).toBe(outcome?.status === "sent" && outcome.txHash);
    expect(screener.decision(2n)).toBeUndefined();
  });

  it("decides each shield once over many rounds and only screens new shields", async () => {
    const { pool, screener } = setup();
    pool.add(CLEAN);
    await screener.round();
    await screener.round();
    pool.add(CLEAN);
    await screener.round();
    expect(pool.sent().map((batch) => batch.shieldIds)).toEqual([[1n], [2n]]);
  });

  it("does not decide a shield that is no longer queued", async () => {
    const { pool, screener } = setup();
    pool.add(CLEAN);
    pool.add(CLEAN);
    pool.setState(1n, "refunded");
    await screener.round();
    expect(pool.sent().map((batch) => batch.shieldIds)).toEqual([[2n]]);
  });

  it("does not send the same decision again while the chain still shows the shield as queued", async () => {
    const { pool, screener } = setup();
    pool.add(CLEAN);
    await screener.round();
    pool.setState(1n, "waiting");
    await screener.round();
    expect(pool.sent()).toHaveLength(1);
  });

  it("sends a batch again in the next round after a failed send", async () => {
    const { pool, screener, outcomes } = setup();
    pool.add(CLEAN);
    pool.failSends(true);
    await screener.round();
    expect(outcomes.map((outcome) => outcome.status)).toEqual(["failed"]);
    pool.failSends(false);
    await screener.round();
    expect(pool.sent().map((batch) => batch.shieldIds)).toEqual([[1n]]);
  });

  it("decides nothing before the sanctions list is loaded", async () => {
    const { pool, screener } = setup(() => undefined);
    pool.add(CLEAN);
    const report = await screener.round();
    expect(report.status).toBe("no-list");
    expect(pool.sent()).toEqual([]);
  });

  it("decides nothing in a round in which the chain cannot be read", async () => {
    const { pool, screener } = setup();
    pool.add(CLEAN);
    pool.failReads(true);
    const report = await screener.round();
    expect(report.status).toBe("chain-error");
    pool.failReads(false);
    await screener.round();
    expect(pool.sent().map((batch) => batch.shieldIds)).toEqual([[1n]]);
  });

  it("splits many shields into batches of the batch limit", async () => {
    const { pool, screener } = setup(() => LIST, 2);
    pool.add(CLEAN);
    pool.add(CLEAN);
    pool.add(CLEAN);
    await screener.round();
    expect(pool.sent().map((batch) => batch.shieldIds)).toEqual([[1n, 2n], [3n]]);
  });

  it("runs one round at a time", async () => {
    const { pool, screener } = setup();
    pool.add(CLEAN);
    await Promise.all([screener.round(), screener.round()]);
    expect(pool.sent()).toHaveLength(1);
  });
});
