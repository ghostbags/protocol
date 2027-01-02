import type { AccountKey } from "@ghostbags/crypto";
import type { Result } from "better-result";
import type { Hex } from "viem";
import type { Address } from "../chains/types.ts";
import type { GhostClientData } from "../client/create-ghost-client.ts";
import { readGhostAccount } from "../contracts/read-ghost-account.ts";
import type { ContractNotDeployedError } from "../errors/contract-not-deployed-error.ts";
import type { ChainError } from "../errors/to-chain-error.ts";
import { throwOnError } from "../shell/throw-on-error.ts";

export type GetGhostAccountParameters = {
  readonly accountKey: AccountKey;
};

export type GetGhostAccountReturnType = {
  readonly address: Address;
  readonly publicKeyHash: Hex;
  readonly deployed: boolean;
  readonly nonce: bigint;
};

export type GetGhostAccountErrorType = ChainError | ContractNotDeployedError;

const get = async (
  client: GhostClientData,
  parameters: GetGhostAccountParameters,
): Promise<Result<GetGhostAccountReturnType, GetGhostAccountErrorType>> =>
  (await readGhostAccount(client, parameters.accountKey.publicKeyHash)).map(
    ({ address, publicKeyHash, deployed, nonce }) => ({ address, publicKeyHash, deployed, nonce }),
  );

export const getGhostAccount: (
  client: GhostClientData,
  parameters: GetGhostAccountParameters,
) => Promise<GetGhostAccountReturnType> = throwOnError(get);
