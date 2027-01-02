import { Result } from "better-result";
import { parseEventLogs } from "viem";
import type { Hash } from "viem";
import type { Address } from "../chains/types.ts";
import type { GhostClientData } from "../client/create-ghost-client.ts";
import { toPublicClient, toWalletClient } from "../client/viem-clients.ts";
import { walletAccount } from "../client/wallet-account.ts";
import { ghostAccountAbi } from "../contracts/ghost-account-abi.ts";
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
import type { GhostAccountExecutePlan } from "./prepare-ghost-account-execute.ts";

export type SubmitGhostAccountExecuteParameters = GhostAccountExecutePlan;

export type SubmitGhostAccountExecuteReturnType = {
  readonly transactionHash: Hash;
  readonly blockNumber: bigint;
  readonly nonce: bigint;
};

export type SubmitGhostAccountExecuteErrorType =
  | ChainError
  | GhostAccountFailedError
  | GhostAccountRejectedError
  | NoWalletAccountError;

const ACTION = "GhostAccount call";

const sendExecute = (
  client: GhostClientData,
  plan: SubmitGhostAccountExecuteParameters,
  account: Address,
): Promise<Result<Hash, GhostAccountRejectedError | ChainError>> =>
  Result.tryPromise({
    try: async () => {
      const { request } = await toPublicClient(client).simulateContract({
        account,
        address: plan.ghostAccount,
        abi: ghostAccountAbi,
        functionName: "execute",
        args: [plan.call, plan.nonce, plan.signature],
      });
      return toWalletClient(client, account).writeContract(request);
    },
    catch: toGhostAccountSendError(ACTION),
  });

type Executed = { readonly ghostAccount: Address; readonly nonce: bigint };

const waitForReceipt = (
  client: GhostClientData,
  hash: Hash,
): Promise<Result<GhostAccountReceipt<Executed>, ChainError>> =>
  Result.tryPromise({
    try: () =>
      toPublicClient(client)
        .waitForTransactionReceipt({ hash })
        .then((receipt): GhostAccountReceipt<Executed> => ({
          status: receipt.status,
          transactionHash: receipt.transactionHash,
          blockNumber: receipt.blockNumber,
          events: parseEventLogs({
            abi: ghostAccountAbi,
            eventName: "Executed",
            logs: receipt.logs,
          }).map((log) => ({ ghostAccount: log.address, nonce: log.args.nonce })),
        })),
    catch: toChainError,
  });

const executed = (
  plan: SubmitGhostAccountExecuteParameters,
  receipt: GhostAccountReceipt<Executed>,
): Result<SubmitGhostAccountExecuteReturnType, GhostAccountFailedError> => {
  if (receipt.status !== "success") {
    return Result.err(ghostAccountFailed(receipt.transactionHash, ACTION, "reverted"));
  }
  const event = receipt.events.find(
    (call) =>
      call.ghostAccount.toLowerCase() === plan.ghostAccount.toLowerCase() &&
      call.nonce === plan.nonce,
  );
  return event === undefined
    ? Result.err(ghostAccountFailed(receipt.transactionHash, ACTION, "has no Executed event"))
    : Result.ok({
        transactionHash: receipt.transactionHash,
        blockNumber: receipt.blockNumber,
        nonce: plan.nonce,
      });
};

const submit = async (
  client: GhostClientData,
  plan: SubmitGhostAccountExecuteParameters,
): Promise<Result<SubmitGhostAccountExecuteReturnType, SubmitGhostAccountExecuteErrorType>> =>
  Result.gen(async function* () {
    const account = yield* Result.await(walletAccount(client, plan.account));
    const hash = yield* Result.await(sendExecute(client, plan, account));
    const receipt = yield* Result.await(waitForReceipt(client, hash));
    return executed(plan, receipt);
  });

export const submitGhostAccountExecute: (
  client: GhostClientData,
  plan: SubmitGhostAccountExecuteParameters,
) => Promise<SubmitGhostAccountExecuteReturnType> = throwOnError(submit);
