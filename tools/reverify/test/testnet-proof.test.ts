import { beforeAll, describe, expect, it } from "vite-plus/test";
import { decodePoolCall, reverifyProof } from "../src/index.ts";
import { PRIVATE_SEND_POOL, TESTNET_PROOF, transaction } from "./fixtures.ts";
import { loadLibrary } from "./proofs.ts";

const CHAIN = { chainId: 1952n, pool: PRIVATE_SEND_POOL.pool };
const SEND = transaction(PRIVATE_SEND_POOL, "0x97ce");

describe("reverifyProof of a testnet private send", () => {
  beforeAll(loadLibrary);

  it("verifies the archived proof with the public data of the transact call", () => {
    const report = decodePoolCall(SEND.input).andThen((call) =>
      reverifyProof({ chain: CHAIN, call, proof: TESTNET_PROOF }),
    );

    expect(report.isOk() && report.value).toMatchObject({
      proofHash: "0x2bfd15a6de46da5f1b609bce43cf56f72b75f0c67a7fb9839fadb6e78cd40a9f",
      proofHashMatches: true,
      starkValid: true,
      valid: true,
    });
  });

  it("fails after one changed byte anywhere in the proof", () => {
    [0, 1000, 90_000, TESTNET_PROOF.length - 1].forEach((at) => {
      const changed = TESTNET_PROOF.with(at, (TESTNET_PROOF[at] ?? 0) ^ 0x01);
      const report = decodePoolCall(SEND.input).andThen((call) =>
        reverifyProof({ chain: CHAIN, call, proof: changed }),
      );

      expect(report.isOk() && report.value).toMatchObject({
        proofHashMatches: false,
        starkValid: false,
        valid: false,
      });
    });
  });

  it("fails the STARK check on another chain", () => {
    const report = decodePoolCall(SEND.input).andThen((call) =>
      reverifyProof({ chain: { ...CHAIN, chainId: 196n }, call, proof: TESTNET_PROOF }),
    );

    expect(report.isOk() && report.value).toMatchObject({ starkValid: false, valid: false });
  });
});
