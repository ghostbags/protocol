import { checkKeyBundle } from "@ghostbags/crypto";
import type { Bag } from "@ghostbags/crypto";
import { Result } from "better-result";
import { keccak256 } from "viem";
import type { Hex } from "viem";
import type { Address } from "../chains/types.ts";
import type { GhostClientData } from "../client/create-ghost-client.ts";
import { ghostDirectoryAddress } from "../contracts/ghost-directory-address.ts";
import { registeredBlock } from "../contracts/registered-block.ts";
import { BundleAlreadyRegisteredError } from "../errors/bundle-already-registered-error.ts";
import type { ContractNotDeployedError } from "../errors/contract-not-deployed-error.ts";
import type { InvalidGhostAddressError } from "../errors/invalid-ghost-address-error.ts";
import type { InvalidKeyBundleError } from "../errors/invalid-key-bundle-error.ts";
import type { KeyBundleMismatchError } from "../errors/key-bundle-mismatch-error.ts";
import type { ChainError } from "../errors/to-chain-error.ts";
import { throwOnError } from "../shell/throw-on-error.ts";

export type PrepareRegisterBundleParameters = {
  readonly bag: Bag;
  readonly account?: Address;
};

export type RegisterBundlePlan = {
  readonly ghostDirectory: Address;
  readonly account: Address | undefined;
  readonly ghostAddress: string;
  readonly keyBundle: Hex;
  readonly commitment: Hex;
};

export type PrepareRegisterBundleReturnType = RegisterBundlePlan;

export type PrepareRegisterBundleErrorType =
  | BundleAlreadyRegisteredError
  | ChainError
  | ContractNotDeployedError
  | InvalidGhostAddressError
  | InvalidKeyBundleError
  | KeyBundleMismatchError;

const alreadyRegistered = (
  ghostAddress: string,
  blockNumber: bigint,
): BundleAlreadyRegisteredError =>
  new BundleAlreadyRegisteredError({
    ghostAddress,
    blockNumber,
    message: `The key bundle of ${ghostAddress} is already in GhostDirectory since block ${blockNumber}. Senders can find it; there is nothing to register.`,
  });

const prepare = async (
  client: GhostClientData,
  parameters: PrepareRegisterBundleParameters,
): Promise<Result<RegisterBundlePlan, PrepareRegisterBundleErrorType>> =>
  Result.gen(async function* () {
    const { bag } = parameters;
    const bundle = yield* checkKeyBundle({
      ghostAddress: bag.ghostAddress,
      keyBundle: bag.keyBundle,
    });
    const ghostDirectory = yield* ghostDirectoryAddress(client);
    const commitment = keccak256(bundle.bytes);
    const blockNumber = yield* Result.await(registeredBlock(client, ghostDirectory, commitment));
    return blockNumber === 0n
      ? Result.ok({
          ghostDirectory,
          account: parameters.account,
          ghostAddress: bag.ghostAddress,
          keyBundle: bundle.bytes,
          commitment,
        })
      : Result.err(alreadyRegistered(bag.ghostAddress, blockNumber));
  });

export const prepareRegisterBundle: (
  client: GhostClientData,
  parameters: PrepareRegisterBundleParameters,
) => Promise<PrepareRegisterBundleReturnType> = throwOnError(prepare);
