import { Result } from "better-result";
import type { Hex } from "viem";
import type { Address } from "../chains/types.ts";
import type { GhostClientData } from "../client/create-ghost-client.ts";
import { toPublicClient } from "../client/viem-clients.ts";
import type { ContractNotDeployedError } from "../errors/contract-not-deployed-error.ts";
import { toChainError } from "../errors/to-chain-error.ts";
import type { ChainError } from "../errors/to-chain-error.ts";
import { ghostAccountAbi } from "./ghost-account-abi.ts";
import { ghostAccountFactoryAbi } from "./ghost-account-factory-abi.ts";
import { ghostAccountFactoryAddress } from "./ghost-account-factory-address.ts";

export type GhostAccountState = {
  readonly factory: Address;
  readonly address: Address;
  readonly publicKeyHash: Hex;
  readonly deployed: boolean;
  readonly nonce: bigint;
};

const readAddress = (
  client: GhostClientData,
  factory: Address,
  publicKeyHash: Hex,
): Promise<Result<Address, ChainError>> =>
  Result.tryPromise({
    try: () =>
      toPublicClient(client).readContract({
        address: factory,
        abi: ghostAccountFactoryAbi,
        functionName: "accountAddress",
        args: [publicKeyHash],
      }),
    catch: toChainError,
  });

const readDeployed = (
  client: GhostClientData,
  address: Address,
): Promise<Result<boolean, ChainError>> =>
  Result.tryPromise({
    try: async () => {
      const code = await toPublicClient(client).getCode({ address });
      return code !== undefined && code !== "0x";
    },
    catch: toChainError,
  });

const readNonce = (
  client: GhostClientData,
  address: Address,
): Promise<Result<bigint, ChainError>> =>
  Result.tryPromise({
    try: () =>
      toPublicClient(client).readContract({
        address,
        abi: ghostAccountAbi,
        functionName: "nonce",
      }),
    catch: toChainError,
  });

export const readGhostAccount = (
  client: GhostClientData,
  publicKeyHash: Hex,
): Promise<Result<GhostAccountState, ContractNotDeployedError | ChainError>> =>
  Result.gen(async function* () {
    const factory = yield* ghostAccountFactoryAddress(client);
    const address = yield* Result.await(readAddress(client, factory, publicKeyHash));
    const deployed = yield* Result.await(readDeployed(client, address));
    const nonce = deployed ? yield* Result.await(readNonce(client, address)) : 0n;
    return Result.ok({ factory, address, publicKeyHash, deployed, nonce });
  });
