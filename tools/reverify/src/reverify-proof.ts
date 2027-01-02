import type { CryptoNotLoadedError, ProofChain } from "@ghostbags/crypto";
import { Result, TaggedError } from "better-result";
import { keccak256 } from "viem";
import type { Hex } from "viem";
import type { PoolCall } from "./pool-call.ts";
import { actionProof } from "./transact-action.ts";
import type { ActionProof, ActionProofError } from "./transact-action.ts";

export type ReverifyProofParameters = {
  readonly chain: ProofChain;
  readonly call: PoolCall;
  readonly proof: Uint8Array;
};

export type ProofReport = {
  readonly action: ActionProof["action"];
  readonly proofHash: Hex;
  readonly servedProofHash: Hex;
  readonly proofHashMatches: boolean;
  readonly memoHash: Hex;
  readonly memoHashMatches: boolean;
  readonly statement: ActionProof["statement"];
  readonly starkValid: boolean;
  readonly valid: boolean;
};

export const proofAgreesWithChain = (
  report: Pick<ProofReport, "valid">,
  landed: boolean,
): boolean => report.valid || !landed;

export class NotATransactResultError extends TaggedError("NotATransactResultError")<{
  kind: string;
  message: string;
}> {}

export type ReverifyProofError = NotATransactResultError | ActionProofError | CryptoNotLoadedError;

const onlyTransact = (call: PoolCall): Result<PoolCall, NotATransactResultError> =>
  call.kind === "transact"
    ? Result.ok(call)
    : Result.err(
        new NotATransactResultError({
          kind: call.kind,
          message: `A ${call.kind} result has no STARK proof. Only transact results have one.`,
        }),
      );

const bare = (value: string): string => value.replace(/^0x/, "").toLowerCase();

const sameHex = (left: string, right: string): boolean => bare(left) === bare(right);

export const reverifyProof = (
  parameters: ReverifyProofParameters,
): Result<ProofReport, ReverifyProofError> =>
  Result.gen(function* () {
    const call = yield* onlyTransact(parameters.call);
    const checked = yield* actionProof(parameters.chain, call.result.publicData);
    const starkValid = yield* checked.verify(parameters.proof);
    const servedProofHash = keccak256(parameters.proof);
    const proofHashMatches = sameHex(servedProofHash, call.result.proofHash);
    const memoHash: Hex = `0x${bare(checked.statement.memoHash)}`;
    const memoHashMatches = sameHex(memoHash, checked.claimedMemoHash);
    return Result.ok({
      action: checked.action,
      proofHash: call.result.proofHash,
      servedProofHash,
      proofHashMatches,
      memoHash,
      memoHashMatches,
      statement: checked.statement,
      starkValid,
      valid: proofHashMatches && memoHashMatches && starkValid,
    });
  });
