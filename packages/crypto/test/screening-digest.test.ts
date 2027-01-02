import { encodePacked, keccak256 } from "viem";
import { describe, expect, it } from "vite-plus/test";
import { encodeScreeningBatch, SCREENING_TAG, screeningDigest } from "../src/index.ts";
import type { ScreeningBatch } from "../src/index.ts";

const BATCH: ScreeningBatch = {
  chainId: 1952n,
  pool: "0x5eed0000000000000000000000000000000000b1",
  decision: "approve",
  shieldIds: [1n, 2n, 7n],
};

const independentEncoding = (batch: ScreeningBatch, decisionByte: number) =>
  encodePacked(
    ["string", "bytes32", "uint8", "bytes32"],
    [
      "GhostBags.v1.screen",
      keccak256(
        encodePacked(["string", "uint256", "address"], ["GhostBags.v1", batch.chainId, batch.pool]),
      ),
      decisionByte,
      keccak256(encodePacked(["uint256[]"], [[...batch.shieldIds]])),
    ],
  );

const fieldOf = (batch: ScreeningBatch): string | undefined =>
  screeningDigest(batch).match({
    ok: () => undefined,
    err: (error) => error.field,
  });

describe("screeningDigest", () => {
  it("packs the tag, the pool domain, the decision and the hash of the shield ids", () => {
    const encoded = encodeScreeningBatch(BATCH).unwrap();

    expect(SCREENING_TAG).toBe("GhostBags.v1.screen");
    expect(encoded).toBe(independentEncoding(BATCH, 1));
    expect((encoded.length - 2) / 2).toBe(19 + 32 + 1 + 32);
  });

  it("is the keccak256 of the packed input", () => {
    expect(screeningDigest(BATCH).unwrap()).toBe(keccak256(independentEncoding(BATCH, 1)));
  });

  it("uses decision byte 2 for a reject, so an approval signature never counts as a reject", () => {
    const reject = { ...BATCH, decision: "reject" } as const;

    expect(encodeScreeningBatch(reject).unwrap()).toBe(independentEncoding(reject, 2));
    expect(screeningDigest(reject).unwrap()).not.toBe(screeningDigest(BATCH).unwrap());
  });

  it("depends on the order of the shield ids", () => {
    const reordered = { ...BATCH, shieldIds: [2n, 1n, 7n] };

    expect(screeningDigest(reordered).unwrap()).not.toBe(screeningDigest(BATCH).unwrap());
  });

  it("refuses an empty batch, a shield id of 0 or above 2^256 - 1, and a bad pool", () => {
    expect(fieldOf({ ...BATCH, shieldIds: [] })).toBe("shieldIds");
    expect(fieldOf({ ...BATCH, shieldIds: [1n, 0n] })).toBe("shieldIds");
    expect(fieldOf({ ...BATCH, shieldIds: [2n ** 256n] })).toBe("shieldIds");
    expect(fieldOf({ ...BATCH, pool: "0x1234" })).toBe("pool");
    expect(fieldOf({ ...BATCH, chainId: -1n })).toBe("chainId");
  });
});
