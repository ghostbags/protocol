import type { TransferProofVector } from "@ghostbags/crypto";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import { reverifyProof } from "../src/index.ts";
import {
  loadLibrary,
  proofOf,
  publicDataOf,
  readTransferVectors,
  transactCall,
  withAction,
} from "./proofs.ts";

const VECTORS = readTransferVectors();
const [FIRST, SECOND] = VECTORS;

const chainOf = (vector: TransferProofVector) => ({
  chainId: BigInt(vector.chainId),
  pool: vector.pool,
});

describe("reverifyProof", () => {
  let proof: Uint8Array = new Uint8Array();

  beforeAll(() => {
    loadLibrary();
    proof = FIRST === undefined ? proof : proofOf(FIRST);
  });

  it("verifies a private send proof with the public data of its transact result", () => {
    if (FIRST === undefined) {
      return expect.fail("no transfer-proofs vector");
    }
    const report = reverifyProof({
      chain: chainOf(FIRST),
      call: transactCall(FIRST, publicDataOf(FIRST)),
      proof,
    });

    expect(report.isOk()).toBe(true);
    expect(report.isOk() && report.value).toMatchObject({
      action: "privateSend",
      proofHashMatches: true,
      memoHashMatches: true,
      starkValid: true,
      valid: true,
    });
  });

  it("fails the proof hash and the STARK check after one changed byte in the proof", () => {
    if (FIRST === undefined) {
      return expect.fail("no transfer-proofs vector");
    }
    const changed = proof.with(1000, (proof[1000] ?? 0) ^ 1);
    const report = reverifyProof({
      chain: chainOf(FIRST),
      call: transactCall(FIRST, publicDataOf(FIRST)),
      proof: changed,
    });

    expect(report.isOk() && report.value).toMatchObject({
      proofHashMatches: false,
      starkValid: false,
      valid: false,
    });
  });

  it("fails the STARK check for the same send on another Pool", () => {
    if (FIRST === undefined || SECOND === undefined) {
      return expect.fail("no transfer-proofs vector");
    }
    const report = reverifyProof({
      chain: chainOf(SECOND),
      call: transactCall(FIRST, publicDataOf(FIRST)),
      proof,
    });

    expect(report.isOk() && report.value).toMatchObject({
      proofHashMatches: true,
      memoHashMatches: false,
      starkValid: false,
      valid: false,
    });
  });

  it("refuses an action word that it does not know", () => {
    if (FIRST === undefined) {
      return expect.fail("no transfer-proofs vector");
    }
    const report = reverifyProof({
      chain: chainOf(FIRST),
      call: transactCall(FIRST, withAction(publicDataOf(FIRST), 7)),
      proof,
    });

    expect(report.isErr() && report.error._tag).toBe("UnknownActionError");
  });

  it("refuses a commitShields result, because it has no proof", () => {
    if (FIRST === undefined) {
      return expect.fail("no transfer-proofs vector");
    }
    const call = transactCall(FIRST, publicDataOf(FIRST));
    const report = reverifyProof({
      chain: chainOf(FIRST),
      call: { ...call, kind: "commitShields" },
      proof,
    });

    expect(report.isErr() && report.error._tag).toBe("NotATransactResultError");
  });
});
