import { getAddress } from "viem";
import { describe, expect, it } from "vite-plus/test";
import { planMerges } from "../src/index.ts";
import type { BagNote } from "../src/index.ts";

const TOKEN = getAddress("0x00000000000000000000000000000000000000a1");

const noteOf = (leafIndex: number, value: bigint, spent = false): BagNote => ({
  leafIndex,
  commitment: `0x${leafIndex.toString(16).padStart(2, "0").repeat(48)}`,
  nullifier: `0x${leafIndex.toString(16).padStart(2, "0").repeat(32)}`,
  token: TOKEN,
  asset: 1,
  value,
  blinding: "07".repeat(48),
  channel: "self",
  messageNumber: leafIndex + 1,
  blockNumber: 100n,
  transactionHash: `0x${"ab".repeat(32)}`,
  spent,
});

const ten = noteOf(0, 10n);
const twenty = noteOf(1, 20n);
const fifteen = noteOf(2, 15n);

describe("planMerges", () => {
  it("plans 2 merges for notes of 10, 20 and 15 before an unshield of 40", () => {
    expect(
      planMerges([ten, twenty, fifteen], { amount: 40n, fee: 1n, action: "unshield" }),
    ).toEqual({
      status: "planned",
      merges: [
        {
          inputs: [
            { source: "note", note: twenty },
            { source: "note", note: fifteen },
          ],
          value: 34n,
          fee: 1n,
        },
        {
          inputs: [
            { source: "merge", merge: 0 },
            { source: "note", note: ten },
          ],
          value: 43n,
          fee: 1n,
        },
      ],
      inputs: [{ source: "merge", merge: 1 }],
      value: 43n,
    });
  });

  it("plans no merge for an unshield when one note holds the amount and the fee", () => {
    expect(
      planMerges([ten, twenty, fifteen], { amount: 14n, fee: 1n, action: "unshield" }),
    ).toEqual({
      status: "planned",
      merges: [],
      inputs: [{ source: "note", note: fifteen }],
      value: 15n,
    });
  });

  it("plans no merge for a send when 2 notes hold the amount and the fee", () => {
    expect(planMerges([ten, twenty, fifteen], { amount: 34n, fee: 1n, action: "send" })).toEqual({
      status: "planned",
      merges: [],
      inputs: [
        { source: "note", note: fifteen },
        { source: "note", note: twenty },
      ],
      value: 35n,
    });
  });

  it("plans 1 merge for a send when 2 notes are not enough, and spends the merged note with the last note", () => {
    expect(planMerges([ten, twenty, fifteen], { amount: 40n, fee: 1n, action: "send" })).toEqual({
      status: "planned",
      merges: [
        {
          inputs: [
            { source: "note", note: twenty },
            { source: "note", note: fifteen },
          ],
          value: 34n,
          fee: 1n,
        },
      ],
      inputs: [
        { source: "merge", merge: 0 },
        { source: "note", note: ten },
      ],
      value: 44n,
    });
  });

  it("does not merge spent notes or notes that hold no more than the fee", () => {
    const plan = planMerges([noteOf(3, 100n, true), noteOf(4, 1n), ten, twenty, fifteen], {
      amount: 40n,
      fee: 1n,
      action: "unshield",
    });
    expect(plan.status === "planned" ? plan.value : plan).toBe(43n);
  });

  it("gives the amount with every fee when the fees of the merges leave too little", () => {
    expect(
      planMerges([ten, twenty, fifteen], { amount: 43n, fee: 1n, action: "unshield" }),
    ).toEqual({ status: "insufficient", required: 46n, available: 45n });
  });

  it("gives the amount and the fee when the Bag has no note", () => {
    expect(planMerges([], { amount: 5n, fee: 1n, action: "send" })).toEqual({
      status: "insufficient",
      required: 6n,
      available: 0n,
    });
  });
});
