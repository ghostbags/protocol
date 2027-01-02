import {
  decodeTransactData,
  PRIVATE_SEND_ACTION,
  privateSendStatement,
  verifyTransferProof,
} from "@ghostbags/crypto";
import type {
  CryptoNotLoadedError,
  DigestFieldError,
  ProofChain,
  TransactDataError,
  TransferStatement,
} from "@ghostbags/crypto";
import { Result, TaggedError } from "better-result";
import { decodeAbiParameters } from "viem";
import type { Hex } from "viem";

export type ActionProof = {
  readonly action: "privateSend";
  readonly claimedMemoHash: Hex;
  readonly statement: TransferStatement;
  readonly verify: (proof: Uint8Array) => Result<boolean, CryptoNotLoadedError>;
};

export class UnknownActionError extends TaggedError("UnknownActionError")<{
  action: number | undefined;
  message: string;
}> {}

export type ActionProofError = UnknownActionError | TransactDataError | DigestFieldError;

const ACTION_WORD = [{ type: "uint8" }] as const;

const unknownAction = (action: number | undefined): UnknownActionError =>
  new UnknownActionError({
    action,
    message:
      action === undefined
        ? "The transact public data does not start with an action word."
        : `The transact public data has action ${action}, and this command knows only action ${PRIVATE_SEND_ACTION} (Private send).`,
  });

const actionWord = (publicData: Hex): Result<number, UnknownActionError> =>
  Result.try({
    try: () => decodeAbiParameters(ACTION_WORD, publicData)[0],
    catch: () => unknownAction(undefined),
  });

const verifyTransfer =
  (statement: TransferStatement) =>
  (proof: Uint8Array): Result<boolean, CryptoNotLoadedError> =>
    verifyTransferProof(statement, proof).match({
      ok: () => Result.ok(true),
      err: (error) =>
        error._tag === "InvalidTransferProofError" ? Result.ok(false) : Result.err(error),
    });

const privateSendProof = (
  chain: ProofChain,
  publicData: Hex,
): Result<ActionProof, TransactDataError | DigestFieldError> =>
  decodeTransactData(publicData).andThen((data) =>
    privateSendStatement({ ...chain, data }).map((statement) => ({
      action: "privateSend" as const,
      claimedMemoHash: data.memoHash,
      statement,
      verify: verifyTransfer(statement),
    })),
  );

export const actionProof = (
  chain: ProofChain,
  publicData: Hex,
): Result<ActionProof, ActionProofError> =>
  actionWord(publicData).andThen((action) => {
    switch (action) {
      case PRIVATE_SEND_ACTION:
        return privateSendProof(chain, publicData);
      default:
        return Result.err(unknownAction(action));
    }
  });
