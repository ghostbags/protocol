import { appRegistrationDigest, signWithAppKey } from "@ghostbags/crypto";
import type { AppKey, DigestFieldError } from "@ghostbags/crypto";
import { Result } from "better-result";
import { bytesToHex, hexToBytes, keccak256 } from "viem";
import type { Hex } from "viem";
import type { Address } from "../chains/types.ts";
import type { GhostClientData } from "../client/create-ghost-client.ts";
import { toPublicClient } from "../client/viem-clients.ts";
import { ghostPassAbi } from "../contracts/ghost-pass-abi.ts";
import { ghostPassAddress } from "../contracts/ghost-pass-address.ts";
import { AppKeyAlreadyRegisteredError } from "../errors/app-key-already-registered-error.ts";
import type { ContractNotDeployedError } from "../errors/contract-not-deployed-error.ts";
import { InvalidAppFeeError } from "../errors/invalid-app-fee-error.ts";
import type { InvalidAppKeyError } from "../errors/invalid-app-key-error.ts";
import { InvalidAppRegistrationError } from "../errors/invalid-app-registration-error.ts";
import { toChainError } from "../errors/to-chain-error.ts";
import type { ChainError } from "../errors/to-chain-error.ts";
import { throwOnError } from "../shell/throw-on-error.ts";

export const MAX_APP_FEE_BPS = 30;

const REGISTRATION_NONCE = 0n;

export type PrepareRegisterAppParameters = {
  readonly appKey: AppKey;
  readonly account: Address;
  readonly name: string;
  readonly feeRecipient: Address;
  readonly feeBps: number;
};

export type RegisterAppPlan = {
  readonly ghostPass: Address;
  readonly account: Address;
  readonly name: string;
  readonly feeRecipient: Address;
  readonly feeBps: number;
  readonly publicKey: Hex;
  readonly digest: Hex;
  readonly signature: Hex;
};

export type PrepareRegisterAppReturnType = RegisterAppPlan;

export type PrepareRegisterAppErrorType =
  | AppKeyAlreadyRegisteredError
  | ChainError
  | ContractNotDeployedError
  | InvalidAppFeeError
  | InvalidAppKeyError
  | InvalidAppRegistrationError;

const checkFee = (feeBps: number): Result<number, InvalidAppFeeError> =>
  Number.isInteger(feeBps) && feeBps >= 0 && feeBps <= MAX_APP_FEE_BPS
    ? Result.ok(feeBps)
    : Result.err(
        new InvalidAppFeeError({
          feeBps,
          maxFeeBps: MAX_APP_FEE_BPS,
          message: `An App fee is a whole number of basis points from 0 to ${MAX_APP_FEE_BPS}, but it is ${feeBps}.`,
        }),
      );

const toRegistrationError = ({
  field,
  message,
}: Pick<DigestFieldError, "field" | "message">): InvalidAppRegistrationError =>
  new InvalidAppRegistrationError({ field, message });

const checkKeyIsFree = async (
  client: GhostClientData,
  ghostPass: Address,
  publicKey: Hex,
): Promise<Result<Hex, ChainError | AppKeyAlreadyRegisteredError>> =>
  (
    await Result.tryPromise({
      try: () =>
        toPublicClient(client).readContract({
          address: ghostPass,
          abi: ghostPassAbi,
          functionName: "appIdOfPublicKeyHash",
          args: [keccak256(publicKey)],
        }),
      catch: toChainError,
    })
  ).andThen((appId) =>
    appId === 0n
      ? Result.ok(publicKey)
      : Result.err(
          new AppKeyAlreadyRegisteredError({
            appId: Number(appId),
            message: `This App key already registered App ${appId}. Derive a new App key with the next key number.`,
          }),
        ),
  );

const prepare = async (
  client: GhostClientData,
  parameters: PrepareRegisterAppParameters,
): Promise<Result<RegisterAppPlan, PrepareRegisterAppErrorType>> =>
  Result.gen(async function* () {
    const feeBps = yield* checkFee(parameters.feeBps);
    const ghostPass = yield* ghostPassAddress(client);
    const digest = yield* appRegistrationDigest({
      chainId: BigInt(client.chain.id),
      ghostPass,
      holder: parameters.account,
      name: parameters.name,
      feeRecipient: parameters.feeRecipient,
      feeBps,
      nonce: REGISTRATION_NONCE,
    }).mapError(toRegistrationError);
    const signed = yield* signWithAppKey(parameters.appKey, hexToBytes(digest));
    const publicKey = yield* Result.await(
      checkKeyIsFree(client, ghostPass, bytesToHex(parameters.appKey.publicKey)),
    );
    return Result.ok({
      ghostPass,
      account: parameters.account,
      name: parameters.name,
      feeRecipient: parameters.feeRecipient,
      feeBps,
      publicKey,
      digest,
      signature: bytesToHex(signed.signature),
    });
  });

export const prepareRegisterApp: (
  client: GhostClientData,
  parameters: PrepareRegisterAppParameters,
) => Promise<PrepareRegisterAppReturnType> = throwOnError(prepare);
