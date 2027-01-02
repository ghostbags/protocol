import { describe, expect, it } from "vite-plus/test";
import { proofReportLines } from "../src/report-text.ts";
import type { ProofReport } from "../src/index.ts";

const HASH = `0x${"ab".repeat(32)}` as const;

const report = (valid: boolean): ProofReport => ({
  action: "privateSend",
  proofHash: HASH,
  servedProofHash: HASH,
  proofHashMatches: valid,
  memoHash: HASH,
  memoHashMatches: true,
  statement: {
    air: "orbinum/transfer/v1-n2",
    roots: [],
    nullifiers: [],
    commitments: [],
    asset: 1,
    fee: "0",
    memoHash: "ab".repeat(32),
  },
  starkValid: valid,
  valid,
});

const agreement = (lines: ReadonlyArray<string>): string | undefined =>
  lines.find((line) => line.startsWith("agrees with the chain:"));

describe("proofReportLines", () => {
  it.each([
    [true, true, "yes"],
    [true, false, "yes"],
    [false, false, "yes"],
    [false, true, "no"],
  ])("for a valid proof %s that landed %s says it agrees: %s", (valid, landed, expected) => {
    expect(agreement(proofReportLines(report(valid), landed))).toBe(
      `agrees with the chain: ${expected}`,
    );
  });
});
