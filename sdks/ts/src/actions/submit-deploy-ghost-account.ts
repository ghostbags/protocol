import { Result } from "better-result";
import { parseEventLogs } from "viem";
import type { Hash } from "viem";
import type { Address } from "../chains/types.ts";
import type { GhostClientData } from "../client/create-ghost-client.ts";
import { toPublicClient, toWalletClient } from "../client/viem-clients.ts";
import { walletAccount } from "../client/wallet-account.ts";
import { ghostAccountFactoryAbi } from "../contracts/ghost-account-factory-abi.ts";
import {
  ghostAccountFailed,
  toGhostAccountSendError,
} from "../contracts/ghost-account-transaction.ts";
import type { GhostAccountReceipt } from "../contracts/ghost-account-transaction.ts";
import type { GhostAccountFailedError } from "../errors/ghost-account-failed-error.ts";
import type { GhostAccountRejectedError } from "../errors/ghost-account-rejected-error.ts";
import type { NoWalletAccountError } from "../errors/no-wallet-account-error.ts";
import { toChainError } from "../errors/to-chain-error.ts";
import type { ChainError } from "../errors/to-chain-error.ts";
import { throwOnError } from "../shell/throw-on-error.ts";
import type { DeployGhostAccountPlan } from "./prepare-deploy-ghost-account.ts";

export type SubmitDeployGhostAccountParameters = DeployGhostAccountPlan;

export type SubmitDeployGhostAccountReturnType = {
  readonly ghostAccount: Address;
  readonly transactionHash: Hash;
  readonly blockNumber: bigint;
};

export type SubmitDeployGhostAccountErrorType =
  | ChainError
  | GhostAccountFailedError
  | GhostAccountRejectedError
  | NoWalletAccountError;

const ACTION = "GhostAccount deploy";

const sameAddress = (left: string, right: string): boolean =>
  left.toLowerCase() === right.toLowerCase();

const sendDeploy = (
  client: GhostClientData,
  plan: SubmitDeployGhostAccountParameters,
  account: Address,
): Promise<Result<Hash, GhostAccountRejectedError | ChainError>> =>
  Result.tryPromise({
    try: async () => {
      const { request } = await toPublicClient(client).simulateContract({
        account,
        address: plan.factory,
        abi: ghostAccountFactoryAbi,
        functionName: "deploy",
        args: [plan.publicKeyHash],
      });
      return toWalletClient(client, account).writeContract(request);
    },
    catch: toGhostAccountSendError(ACTION),
  });

type Deployed = { readonly factory: Address; readonly account: Address };

const waitForReceipt = (
  client: GhostClientData,
  hash: Hash,
): Promise<Result<GhostAccountReceipt<Deployed>, ChainError>> =>
  Result.tryPromise({
    try: () =>
      toPublicClient(client)
        .waitForTransactionReceipt({ hash })
        .then((receipt): GhostAccountReceipt<Deployed> => ({
          status: receipt.status,
          transactionHash: receipt.transactionHash,
          blockNumber: receipt.blockNumber,
          events: parseEventLogs({
            abi: ghostAccountFactoryAbi,
            eventName: "AccountDeployed",
            logs: receipt.logs,
          }).map((log) => ({ factory: log.address, account: log.args.account })),
        })),
    catch: toChainError,
  });

const deployedAccount = (
  plan: SubmitDeployGhostAccountParameters,
  receipt: GhostAccountReceipt<Deployed>,
): Result<SubmitDeployGhostAccountReturnType, GhostAccountFailedError> => {
  if (receipt.status !== "success") {
    return Result.err(ghostAccountFailed(receipt.transactionHash, ACTION, "reverted"));
  }
  const event = receipt.events.find(
    (deployed) =>
      sameAddress(deployed.factory, plan.factory) &&
      sameAddress(deployed.account, plan.ghostAccount),
  );
  return event === undefined
    ? Result.err(
        ghostAccountFailed(receipt.transactionHash, ACTION, "has no AccountDeployed event"),
      )
    : Result.ok({
        ghostAccount: plan.ghostAccount,
        transactionHash: receipt.transactionHash,
        blockNumber: receipt.blockNumber,
      });
};

const submit = async (
  client: GhostClientData,
  plan: SubmitDeployGhostAccountParameters,
): Promise<Result<SubmitDeployGhostAccountReturnType, SubmitDeployGhostAccountErrorType>> =>
  Result.gen(async function* () {
    const account = yield* Result.await(walletAccount(client, plan.account));
    const hash = yield* Result.await(sendDeploy(client, plan, account));
    const receipt = yield* Result.await(waitForReceipt(client, hash));
    return deployedAccount(plan, receipt);
  });

export const submitDeployGhostAccount: (
  client: GhostClientData,
  plan: SubmitDeployGhostAccountParameters,
) => Promise<SubmitDeployGhostAccountReturnType> = throwOnError(submit);
