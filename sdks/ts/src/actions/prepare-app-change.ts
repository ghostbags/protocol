import { appChangeDigest, signWithAppKey } from "@ghostbags/crypto";
import type { AppKey, DigestFieldError } from "@ghostbags/crypto";
import { Result } from "better-result";
import { bytesToHex, hexToBytes, keccak256 } from "viem";
import type { Hex } from "viem";
import type { Address } from "../chains/types.ts";
import type { GhostClientData } from "../client/create-ghost-client.ts";
import { checkAppFee } from "../contracts/app-fee.ts";
import { ghostPassAddress } from "../contracts/ghost-pass-address.ts";
import { readApp } from "../contracts/read-app.ts";
import type { AppState } from "../contracts/read-app.ts";
import type { ContractNotDeployedError } from "../errors/contract-not-deployed-error.ts";
import { InvalidAppChangeError } from "../errors/invalid-app-change-error.ts";
import type { InvalidAppFeeError } from "../errors/invalid-app-fee-error.ts";
import type { InvalidAppKeyError } from "../errors/invalid-app-key-error.ts";
import type { ChainError } from "../errors/to-chain-error.ts";
import type { UnknownAppError } from "../errors/unknown-app-error.ts";
import { WrongAppKeyError } from "../errors/wrong-app-key-error.ts";
import { throwOnError } from "../shell/throw-on-error.ts";

export type PrepareAppChangeParameters = {
  readonly appKey: AppKey;
  readonly appId: number;
  readonly feeRecipient?: Address;
  readonly feeBps?: number;
  readonly account?: Address;
};

export type AppFeeTiming = "now" | "after24Hours" | "atPendingIncrease";

export type AppChangePlan = {
  readonly ghostPass: Address;
  readonly account: Address | undefined;
  readonly appId: number;
  readonly nonce: bigint;
  readonly feeRecipient: Address;
  readonly feeBps: number;
  readonly feeTiming: AppFeeTiming;
  readonly current: AppState;
  readonly publicKey: Hex;
  readonly digest: Hex;
  readonly signature: Hex;
};

export type PrepareAppChangeReturnType = AppChangePlan;

export type PrepareAppChangeErrorType =
  | ChainError
  | ContractNotDeployedError
  | InvalidAppChangeError
  | InvalidAppFeeError
  | InvalidAppKeyError
  | UnknownAppError
  | WrongAppKeyError;

const checkFeeIfGiven = (
  feeBps: number | undefined,
): Result<number | undefined, InvalidAppFeeError> =>
  feeBps === undefined ? Result.ok(undefined) : checkAppFee(feeBps);

const nextFee = (current: AppState, feeBps: number | undefined): number =>
  feeBps ?? current.pendingFeeIncrease?.feeBps ?? current.feeBps;

const feeTiming = (current: AppState, feeBps: number): AppFeeTiming => {
  if (feeBps <= current.feeBps) {
    return "now";
  }
  return current.pendingFeeIncrease?.feeBps === feeBps ? "atPendingIncrease" : "after24Hours";
};

const checkKey = (current: AppState, publicKey: Hex): Result<Hex, WrongAppKeyError> =>
  keccak256(publicKey) === current.publicKeyHash
    ? Result.ok(publicKey)
    : Result.err(
        new WrongAppKeyError({
          appId: current.appId,
          message: `This App key is not the key of App ${current.appId}. Derive the App key with the key number that registered the App.`,
        }),
      );

const toChangeError = ({
  field,
  message,
}: Pick<DigestFieldError, "field" | "message">): InvalidAppChangeError =>
  new InvalidAppChangeError({ field, message });

const prepare = async (
  client: GhostClientData,
  parameters: PrepareAppChangeParameters,
): Promise<Result<AppChangePlan, PrepareAppChangeErrorType>> =>
  Result.gen(async function* () {
    const requestedFee = yield* checkFeeIfGiven(parameters.feeBps);
    const ghostPass = yield* ghostPassAddress(client);
    const current = yield* Result.await(readApp(client, ghostPass, parameters.appId));
    const publicKey = yield* checkKey(current, bytesToHex(parameters.appKey.publicKey));
    const feeBps = nextFee(current, requestedFee);
    const feeRecipient = parameters.feeRecipient ?? current.feeRecipient;
    const digest = yield* appChangeDigest({
      chainId: BigInt(client.chain.id),
      ghostPass,
      appId: BigInt(parameters.appId),
      feeRecipient,
      feeBps,
      nonce: current.nonce,
    }).mapError(toChangeError);
    const signed = yield* signWithAppKey(parameters.appKey, hexToBytes(digest));
    return Result.ok({
      ghostPass,
      account: parameters.account,
      appId: parameters.appId,
      nonce: current.nonce,
      feeRecipient,
      feeBps,
      feeTiming: feeTiming(current, feeBps),
      current,
      publicKey,
      digest,
      signature: bytesToHex(signed.signature),
    });
  });

export const prepareAppChange: (
  client: GhostClientData,
  parameters: PrepareAppChangeParameters,
) => Promise<PrepareAppChangeReturnType> = throwOnError(prepare);
