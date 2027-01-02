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

const noPoolFunction = (kind: ResultKind): Result<ChainCall, NoPoolFunctionError> =>
  Result.err(
    new NoPoolFunctionError({
      kind,
      message: `The Pool has no function for ${kind} results yet, so the relayer does not send them.`,
    }),
  );

export const poolCall: ResultCall = (result) => {
  const { kind } = result.fields;
  switch (kind) {
    case "commitShields":
      return noPoolFunction(kind);
    case "transact":
      return noPoolFunction(kind);
    default: {
      const unreachable: never = kind;
      return unreachable;
    }
  }
};

export const COMMITTEE_VERIFIER_VERIFY_ABI = parseAbi([
  "function verify(bytes32 digest, bytes signatures) view",
]);

export const committeeVerifierCall =
  (verifier: Address): ResultCall =>
  (result) =>
    Result.ok({
      to: verifier,
      data: encodeFunctionData({
        abi: COMMITTEE_VERIFIER_VERIFY_ABI,
        functionName: "verify",
        args: [result.digest, encodeCommitteeSignatures(result.signatures)],
      }),
    });
