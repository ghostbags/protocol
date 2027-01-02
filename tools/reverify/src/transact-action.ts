import {
  decodeTransactData,
  decodeUnshieldData,
  PRIVATE_SEND_ACTION,
  privateSendStatement,
  transactAction,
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
import type { Result } from "better-result";
import { TaggedError } from "better-result";
import { hexToBytes } from "viem";
import type { Hex } from "viem";
import { unlessNotLoaded } from "./not-loaded.ts";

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
  message: string;
  cause: unknown;
}> {}

export type ActionProofError = UnknownActionError | TransactDataError | DigestFieldError;

const unknownAction = (cause: Readonly<TransactDataError>): UnknownActionError =>
  new UnknownActionError({
    message: `${cause.message} This command knows only action ${PRIVATE_SEND_ACTION} (Private send) and action ${UNSHIELD_ACTION} (Unshield).`,
    cause,
  });

const starkValid = <E>(
  verified: Result<unknown, E | CryptoNotLoadedError>,
): Result<boolean, CryptoNotLoadedError> =>
  unlessNotLoaded(
    verified.map(() => true),
    false,
  );

const verifyTransfer =
  (statement: TransferStatement) =>
  (proof: Uint8Array): Result<boolean, CryptoNotLoadedError> =>
    starkValid(verifyTransferProof(statement, proof));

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
    starkValid(
      verifyUnshield({
        ...chain,
        appId: data.appId,
        maxAppFeeBps: data.maxAppFeeBps,
        token: data.token,
        changeMemo: hexToBytes(data.changeMemo),
        statement,
        proof,
      }),
    );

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
  transactAction(publicData)
    .mapError(unknownAction)
    .andThen((action): Result<ActionProof, ActionProofError> => {
      switch (action) {
        case "privateSend":
          return privateSendProof(chain, publicData);
        case "unshield":
          return unshieldProof(chain, publicData);
        default: {
          const unknown: never = action;
          return unknown;
        }
      }
    });
