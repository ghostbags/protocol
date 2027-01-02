import {
  decodeTransactData,
  decodeUnshieldData,
  PRIVATE_SEND_ACTION,
  privateSendStatement,
  UNSHIELD_ACTION,
  unshieldStatement,
  verifyTransferProof,
  verifyUnshield,
} from "@ghostbags/crypto";
import type {
  CryptoNotLoadedError,
  DigestFieldError,
  ProofChain,
  TransactDataError,
  TransferStatement,
  UnshieldData,
  UnshieldStatement,
} from "@ghostbags/crypto";
import { Result, TaggedError } from "better-result";
import { decodeAbiParameters, hexToBytes } from "viem";
import type { Hex } from "viem";

type StarkCheck = (proof: Uint8Array) => Result<boolean, CryptoNotLoadedError>;

export type ActionProof =
  | {
      readonly action: "privateSend";
      readonly claimedMemoHash: Hex;
      readonly statement: TransferStatement;
      readonly verify: StarkCheck;
    }
  | {
      readonly action: "unshield";
      readonly claimedMemoHash: Hex;
      readonly statement: UnshieldStatement;
      readonly verify: StarkCheck;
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
        : `The transact public data has action ${action}, and this command knows only action ${PRIVATE_SEND_ACTION} (Private send) and action ${UNSHIELD_ACTION} (Unshield).`,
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

const verifyUnshieldWith =
  (chain: ProofChain, data: UnshieldData, statement: UnshieldStatement): StarkCheck =>
  (proof) =>
    verifyUnshield({
      ...chain,
      appId: data.appId,
      maxAppFeeBps: data.maxAppFeeBps,
      token: data.token,
      changeMemo: hexToBytes(data.changeMemo),
      statement,
      proof,
    }).match({
      ok: () => Result.ok(true),
      err: (error) =>
        error._tag === "CryptoNotLoadedError" ? Result.err(error) : Result.ok(false),
    });

const unshieldProof = (
  chain: ProofChain,
  publicData: Hex,
): Result<ActionProof, TransactDataError | DigestFieldError> =>
  decodeUnshieldData(publicData).andThen((data) =>
    unshieldStatement({ ...chain, data }).map((statement) => ({
      action: "unshield" as const,
      claimedMemoHash: data.memoHash,
      statement,
      verify: verifyUnshieldWith(chain, data, statement),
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
      case UNSHIELD_ACTION:
        return unshieldProof(chain, publicData);
      default:
        return Result.err(unknownAction(action));
    }
  });
