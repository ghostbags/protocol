import { checkKeyBundle, parseGhostAddress } from "@ghostbags/crypto";
import { Result } from "better-result";
import { isHex, keccak256 } from "viem";
import type { Hex } from "viem";
import type { GhostClientData } from "../client/create-ghost-client.ts";
import { ghostDirectoryAddress } from "../contracts/ghost-directory-address.ts";
import { registeredBlock } from "../contracts/registered-block.ts";
import { BundleNotFoundError } from "../errors/bundle-not-found-error.ts";
import { BundleNotRegisteredError } from "../errors/bundle-not-registered-error.ts";
import type { ContractNotDeployedError } from "../errors/contract-not-deployed-error.ts";
import { IndexerUnavailableError } from "../errors/indexer-unavailable-error.ts";
import type { InvalidGhostAddressError } from "../errors/invalid-ghost-address-error.ts";
import type { InvalidKeyBundleError } from "../errors/invalid-key-bundle-error.ts";
import type { KeyBundleMismatchError } from "../errors/key-bundle-mismatch-error.ts";
import { ServiceNotConfiguredError } from "../errors/service-not-configured-error.ts";
import type { ChainError } from "../errors/to-chain-error.ts";
import { getFromService } from "../services/get-from-service.ts";
import type { ServiceResponse } from "../services/get-from-service.ts";
import { throwOnError } from "../shell/throw-on-error.ts";
import type { ServiceTransport } from "../transports/types.ts";

export type GetBundleParameters = {
  readonly ghostAddress: string;
};

export type GetBundleReturnType = {
  readonly ghostAddress: string;
  readonly keyBundle: Hex;
  readonly owner: string;
  readonly xWingPublicKey: Hex;
  readonly commitment: Hex;
  readonly blockNumber: bigint;
};

export type GetBundleErrorType =
  | BundleNotFoundError
  | BundleNotRegisteredError
  | ChainError
  | ContractNotDeployedError
  | IndexerUnavailableError
  | InvalidGhostAddressError
  | InvalidKeyBundleError
  | KeyBundleMismatchError
  | ServiceNotConfiguredError;

const HTTP_OK = 200;
const HTTP_NOT_FOUND = 404;

const indexerOf = (client: GhostClientData): Result<ServiceTransport, ServiceNotConfiguredError> =>
  client.indexer === undefined
    ? Result.err(
        new ServiceNotConfiguredError({
          service: "indexer",
          message: "The client has no indexer. Pass indexer: http(url) to createGhostClient.",
        }),
      )
    : Result.ok(client.indexer);

const keyBundleIn = (body: unknown): Hex | undefined =>
  typeof body === "object" &&
  body !== null &&
  "keyBundle" in body &&
  typeof body.keyBundle === "string" &&
  isHex(body.keyBundle, { strict: true })
    ? body.keyBundle
    : undefined;

const unavailable = (cause: unknown): IndexerUnavailableError =>
  new IndexerUnavailableError({
    message: "No indexer gave a key bundle. Try again later or use another indexer.",
    cause,
  });

const bundleOf = (
  ghostAddress: string,
  response: ServiceResponse,
): Result<Hex, BundleNotFoundError | IndexerUnavailableError> => {
  if (response.status === HTTP_NOT_FOUND) {
    return Result.err(
      new BundleNotFoundError({
        ghostAddress,
        message: `No key bundle is registered for ${ghostAddress}. Ask the receiver to register their Bag first.`,
      }),
    );
  }
  const keyBundle = response.status === HTTP_OK ? keyBundleIn(response.body) : undefined;
  return keyBundle === undefined ? Result.err(unavailable(response)) : Result.ok(keyBundle);
};

const fetchBundle = async (
  indexer: ServiceTransport,
  ghostAddress: string,
): Promise<Result<Hex, BundleNotFoundError | IndexerUnavailableError>> =>
  (await getFromService(indexer, `/bundle/${ghostAddress}`))
    .mapError(unavailable)
    .andThen((response) => bundleOf(ghostAddress, response));

const notRegistered = (ghostAddress: string, commitment: Hex): BundleNotRegisteredError =>
  new BundleNotRegisteredError({
    ghostAddress,
    commitment,
    message: `GhostDirectory has no key bundle with the commitment ${commitment}, so the indexer answer for ${ghostAddress} is not on the chain. Do not pay with it.`,
  });

const get = async (
  client: GhostClientData,
  parameters: GetBundleParameters,
): Promise<Result<GetBundleReturnType, GetBundleErrorType>> =>
  Result.gen(async function* () {
    const ghostAddress = yield* parseGhostAddress(parameters.ghostAddress);
    const indexer = yield* indexerOf(client);
    const ghostDirectory = yield* ghostDirectoryAddress(client);
    const keyBundle = yield* Result.await(fetchBundle(indexer, ghostAddress));
    const bundle = yield* checkKeyBundle({ ghostAddress, keyBundle });
    const commitment = keccak256(bundle.bytes);
    const blockNumber = yield* Result.await(registeredBlock(client, ghostDirectory, commitment));
    return blockNumber === 0n
      ? Result.err(notRegistered(ghostAddress, commitment))
      : Result.ok({
          ghostAddress,
          keyBundle: bundle.bytes,
          owner: bundle.owner,
          xWingPublicKey: bundle.xWingPublicKey,
          commitment,
          blockNumber,
        });
  });

export const getBundle: (
  client: GhostClientData,
  parameters: GetBundleParameters,
) => Promise<GetBundleReturnType> = throwOnError(get);
