import { decodeFunctionData, getAddress, parseAbi } from "viem";
import { describe, expect, it } from "vite-plus/test";
import { encodeCommitteeSignatures, poolCall } from "../src/index.ts";
import type { PendingResult } from "../src/index.ts";
import { resultFields } from "./result-fields.ts";

const POOL_ABI = parseAbi([
  "function commitShields((bytes32 proofHash, bytes publicData, bytes oldRoot, bytes newRoot, uint256 nonce) result, bytes signatures)",
  "function transact((bytes32 proofHash, bytes publicData, bytes oldRoot, bytes newRoot, uint256 nonce) result, bytes signatures)",
]);

const pending = (kind: "commitShields" | "transact"): PendingResult => ({
  fields: resultFields(3n, { kind }),
  digest: `0x${"44".repeat(32)}`,
  signatures: [
    { nodeId: 1, publicKey: "0x01", signature: "0x02" },
    { nodeId: 3, publicKey: "0x03", signature: "0x04" },
  ],
});

describe("poolCall", () => {
  it("calls commitShields on the pool of a commitShields result, with no fee", () => {
    const result = pending("commitShields");

    const call = poolCall(result).unwrap();

    expect(getAddress(call.to)).toBe(getAddress(result.fields.pool));
    expect(decodeFunctionData({ abi: POOL_ABI, data: call.data })).toEqual({
      functionName: "commitShields",
      args: [
        {
          proofHash: result.fields.proofHash,
          publicData: result.fields.publicData,
          oldRoot: result.fields.oldRoot,
          newRoot: result.fields.newRoot,
          nonce: 3n,
        },
        encodeCommitteeSignatures(result.signatures),
      ],
    });
  });

  it("calls transact on the pool of a transact result", () => {
    const result = pending("transact");

    const call = poolCall(result).unwrap();

    expect(getAddress(call.to)).toBe(getAddress(result.fields.pool));
    expect(decodeFunctionData({ abi: POOL_ABI, data: call.data })).toEqual({
      functionName: "transact",
      args: [
        {
          proofHash: result.fields.proofHash,
          publicData: result.fields.publicData,
          oldRoot: result.fields.oldRoot,
          newRoot: result.fields.newRoot,
          nonce: 3n,
        },
        encodeCommitteeSignatures(result.signatures),
      ],
    });
  });
});
