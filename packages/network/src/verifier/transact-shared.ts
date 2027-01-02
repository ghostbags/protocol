import type { NoteTree } from "@ghostbags/crypto";
import { memoFormat } from "@orbinum/crypto";
import { Result, TaggedError } from "better-result";
import type { Address, Hex } from "viem";
import { hexToBytes, isAddress, isHex } from "viem";
import type { ChainReadError } from "../indexer/log-follower.ts";

type Pair<T> = readonly [T, T];

export type PoolSnapshot = {
  readonly nonce: bigint;
  readonly root: Hex;
  readonly tree: NoteTree;
  readonly recentRoots: ReadonlyArray<Hex>;
};

export type UnshieldQuote = {
  readonly protocolFeeBps: number;
  readonly appFeeBps: number;
  readonly protocolFee: bigint;
  readonly appFee: bigint;
  readonly netAmount: bigint;
  readonly protocolFeeRecipient: Address;
  readonly appFeeRecipient: Address;
};

export type TokenTransfer = {
  readonly token: Address;
  readonly to: Address;
  readonly amount: bigint;
};

export type TransactChain = {
  readonly chainId: bigint;
  readonly pool: Address;
  readonly view: () => Promise<Result<PoolSnapshot, ChainReadError>>;
  readonly spent: (nullifiers: Pair<Hex>) => Promise<Result<Pair<boolean>, ChainReadError>>;
  readonly assetOf: (token: Address) => Promise<Result<number, ChainReadError>>;
  readonly quoteUnshield: (
    token: Address,
    amount: bigint,
    appId: bigint,
  ) => Promise<Result<UnshieldQuote, ChainReadError>>;
  readonly poolCanPay: (transfer: TokenTransfer) => Promise<Result<boolean, ChainReadError>>;
};

export type TransactLimits = {
  readonly networkFee: bigint;
  readonly maxProofBytes: number;
};

export class VerifyRequestFormatError extends TaggedError("VerifyRequestFormatError")<{
  message: string;
}> {}

export class ProofTooLargeError extends TaggedError("ProofTooLargeError")<{
  bytes: number;
  maxBytes: number;
  message: string;
}> {}

export class InvalidMemoError extends TaggedError("InvalidMemoError")<{
  index: number;
  message: string;
}> {}

export class FeeTooLowError extends TaggedError("FeeTooLowError")<{
  fee: bigint;
  networkFee: bigint;
  message: string;
}> {}

export class MemoHashMismatchError extends TaggedError("MemoHashMismatchError")<{
  message: string;
}> {}

export class UnknownTokenError extends TaggedError("UnknownTokenError")<{
  token: Address;
  asset: number;
  message: string;
}> {}

export class UnknownRootError extends TaggedError("UnknownRootError")<{
  root: Hex;
  message: string;
}> {}

export class NullifierSpentError extends TaggedError("NullifierSpentError")<{
  nullifier: Hex;
  message: string;
}> {}

export class InvalidProofError extends TaggedError("InvalidProofError")<{
  message: string;
  cause?: unknown;
}> {}

export const isObject = (value: unknown): value is object =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const isStrictHex = (value: unknown): value is Hex =>
  typeof value === "string" && isHex(value, { strict: true }) && value.length % 2 === 0;

export const isToken = (value: unknown): value is string =>
  typeof value === "string" && isAddress(value, { strict: false });

export const sameHex = (left: Hex, right: Hex): boolean =>
  left.toLowerCase() === right.toLowerCase();

export const proofBytes = (proof: Hex): number => (proof.length - 2) / 2;

export const checkProofSize = (
  limits: TransactLimits,
  proof: Hex,
): Result<Hex, ProofTooLargeError> =>
  proofBytes(proof) <= limits.maxProofBytes
    ? Result.ok(proof)
    : Result.err(
        new ProofTooLargeError({
          bytes: proofBytes(proof),
          maxBytes: limits.maxProofBytes,
          message: `The proof has ${proofBytes(proof)} bytes, and a node takes at most ${limits.maxProofBytes}.`,
        }),
      );

export const memoFormatOf = (memo: Hex): string | undefined =>
  Result.try(() => memoFormat(hexToBytes(memo))).unwrapOr(undefined);

export const checkNetworkFee = (
  limits: TransactLimits,
  fee: bigint,
): Result<bigint, FeeTooLowError> =>
  fee >= limits.networkFee
    ? Result.ok(fee)
    : Result.err(
        new FeeTooLowError({
          fee,
          networkFee: limits.networkFee,
          message: `The fee of the proof is ${fee} base units, and the Network fee is ${limits.networkFee}.`,
        }),
      );

export const checkTokenAsset = async (
  chain: TransactChain,
  token: Address,
  asset: number,
): Promise<Result<number, UnknownTokenError | ChainReadError>> =>
  (await chain.assetOf(token)).andThen((expected) =>
    expected !== 0 && expected === asset
      ? Result.ok(asset)
      : Result.err(
          new UnknownTokenError({
            token,
            asset,
            message: `The Pool has no token ${token} with asset ${asset}.`,
          }),
        ),
  );

export const checkRecentRoots = (
  view: PoolSnapshot,
  roots: ReadonlyArray<Hex>,
): Result<PoolSnapshot, UnknownRootError> => {
  const unknown = roots.find((root) => !view.recentRoots.some((recent) => sameHex(recent, root)));
  return unknown === undefined
    ? Result.ok(view)
    : Result.err(
        new UnknownRootError({
          root: unknown,
          message: "The proof uses a root that is not one of the recent roots of the Pool.",
        }),
      );
};

export const bare = (value: Hex): string => value.slice(2).toLowerCase();
