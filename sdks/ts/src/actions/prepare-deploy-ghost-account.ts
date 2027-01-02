import type { AccountKey } from "@ghostbags/crypto";
import { Result } from "better-result";
import type { Hex } from "viem";
import type { Address } from "../chains/types.ts";
import type { GhostClientData } from "../client/create-ghost-client.ts";
import { readGhostAccount } from "../contracts/read-ghost-account.ts";
import type { GhostAccountState } from "../contracts/read-ghost-account.ts";
import type { ContractNotDeployedError } from "../errors/contract-not-deployed-error.ts";
import { GhostAccountAlreadyDeployedError } from "../errors/ghost-account-already-deployed-error.ts";
import type { ChainError } from "../errors/to-chain-error.ts";
import { throwOnError } from "../shell/throw-on-error.ts";

export type PrepareDeployGhostAccountParameters = {
  readonly accountKey: AccountKey;
  readonly account?: Address;
};

export type DeployGhostAccountPlan = {
  readonly factory: Address;
  readonly ghostAccount: Address;
  readonly publicKeyHash: Hex;
  readonly account?: Address;
};

export type PrepareDeployGhostAccountReturnType = DeployGhostAccountPlan;

export type PrepareDeployGhostAccountErrorType =
  | ChainError
  | ContractNotDeployedError
  | GhostAccountAlreadyDeployedError;

const notDeployed = (
  state: GhostAccountState,
): Result<GhostAccountState, GhostAccountAlreadyDeployedError> =>
  state.deployed
    ? Result.err(
        new GhostAccountAlreadyDeployedError({
          ghostAccount: state.address,
          message: `The GhostAccount ${state.address} is already deployed. Call it with prepareGhostAccountExecute.`,
        }),
      )
    : Result.ok(state);

const toPlan = (state: GhostAccountState, account: Address | undefined): DeployGhostAccountPlan => {
  const plan = {
    factory: state.factory,
    ghostAccount: state.address,
    publicKeyHash: state.publicKeyHash,
  };
  return account === undefined ? plan : { ...plan, account };
};

const prepare = async (
  client: GhostClientData,
  parameters: PrepareDeployGhostAccountParameters,
): Promise<Result<DeployGhostAccountPlan, PrepareDeployGhostAccountErrorType>> =>
  (await readGhostAccount(client, parameters.accountKey.publicKeyHash))
    .andThen(notDeployed)
    .map((state) => toPlan(state, parameters.account));

export const prepareDeployGhostAccount: (
  client: GhostClientData,
  parameters: PrepareDeployGhostAccountParameters,
) => Promise<PrepareDeployGhostAccountReturnType> = throwOnError(prepare);
