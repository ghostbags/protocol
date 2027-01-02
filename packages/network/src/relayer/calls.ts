import type { ResultKind } from "@ghostbags/crypto";
import { Result, TaggedError } from "better-result";
import type { Address, Hex } from "viem";
import { encodeFunctionData, parseAbi } from "viem";
import { encodeCommitteeSignatures } from "../shared/committee-signatures.ts";
import type { PendingResult } from "../shared/pending-result.ts";

export type ChainCall = {
  readonly to: Address;
  readonly data: Hex;
};

export class NoPoolFunctionError extends TaggedError("NoPoolFunctionError")<{
  kind: ResultKind;
  message: string;
}> {}

export type ResultCall = (result: PendingResult) => Result<ChainCall, NoPoolFunctionError>;

export const POOL_RESULT_ABI = parseAbi([
  "struct SignedResult { bytes32 proofHash; bytes publicData; bytes oldRoot; bytes newRoot; uint256 nonce; }",
  "function commitShields(SignedResult result, bytes signatures)",
  "function transact(SignedResult result, bytes signatures)",
]);

const poolResultCall = (
  functionName: "commitShields" | "transact",
  result: PendingResult,
): ChainCall => ({
  to: result.fields.pool,
  data: encodeFunctionData({
    abi: POOL_RESULT_ABI,
    functionName,
    args: [
      {
        proofHash: result.fields.proofHash,
        publicData: result.fields.publicData,
        oldRoot: result.fields.oldRoot,
        newRoot: result.fields.newRoot,
        nonce: result.fields.nonce,
      },
      encodeCommitteeSignatures(result.signatures),
    ],
  }),
});

export const poolCall: ResultCall = (result) => {
  const { kind } = result.fields;
  switch (kind) {
    case "commitShields":
      return Result.ok(poolResultCall("commitShields", result));
    case "transact":
      return Result.ok(poolResultCall("transact", result));
    default: {
      const unreachable: never = kind;
      return unreachable;
    }
  }
};
