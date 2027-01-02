import { privateSendStatement, verifyTransferProof } from "@ghostbags/crypto";
import type {
  CryptoNotLoadedError,
  DigestFieldError,
  ProofChain,
  TransactDataError,
  TransferStatement,
} from "@ghostbags/crypto";
import { Result, TaggedError } from "better-result";
import { keccak256 } from "viem";
import type { Hex } from "viem";
import type { PoolCall } from "./pool-call.ts";
import { transactAction } from "./transact-action.ts";
import type { TransactAction, UnknownActionError } from "./transact-action.ts";

export type ReverifyProofParameters = {
  readonly chain: ProofChain;
  readonly call: PoolCall;
  readonly proof: Uint8Array;
};

export type ProofReport = {
  readonly action: TransactAction["action"];
  readonly proofHash: Hex;
  readonly servedProofHash: Hex;
  readonly proofHashMatches: boolean;
  readonly memoHashMatches: boolean;
  readonly statement: TransferStatement;
  readonly starkValid: boolean;
  readonly valid: boolean;
};

export class NotATransactResultError extends TaggedError("NotATransactResultError")<{
  kind: string;
  message: string;
}> {}

export type ReverifyProofError =
  | NotATransactResultError
  | UnknownActionError
  | TransactDataError
  | DigestFieldError
  | CryptoNotLoadedError;

const onlyTransact = (call: PoolCall): Result<PoolCall, NotATransactResultError> =>
  call.kind === "transact"
    ? Result.ok(call)
    : Result.err(
        new NotATransactResultError({
          kind: call.kind,
          message: `A ${call.kind} result has no STARK proof. Only transact results have one.`,
        }),
      );

const starkCheck = (
  statement: TransferStatement,
  proof: Uint8Array,
): Result<boolean, CryptoNotLoadedError> =>
  verifyTransferProof(statement, proof).match({
    ok: () => Result.ok(true),
    err: (error) =>
      error._tag === "InvalidTransferProofError" ? Result.ok(false) : Result.err(error),
  });

const sameHex = (left: string, right: string): boolean =>
  left.replace(/^0x/, "").toLowerCase() === right.replace(/^0x/, "").toLowerCase();

export const reverifyProof = (
  parameters: ReverifyProofParameters,
): Result<ProofReport, ReverifyProofError> =>
  Result.gen(function* () {
    const call = yield* onlyTransact(parameters.call);
    const decoded = yield* transactAction(call.result.publicData);
    const statement = yield* privateSendStatement({ ...parameters.chain, data: decoded.data });
    const starkValid = yield* starkCheck(statement, parameters.proof);
    const servedProofHash = keccak256(parameters.proof);
    const proofHashMatches = sameHex(servedProofHash, call.result.proofHash);
    const memoHashMatches = sameHex(statement.memoHash, decoded.data.memoHash);
    return Result.ok({
      action: decoded.action,
      proofHash: call.result.proofHash,
      servedProofHash,
      proofHashMatches,
      memoHashMatches,
      statement,
      starkValid,
      valid: proofHashMatches && memoHashMatches && starkValid,
    });
  });
