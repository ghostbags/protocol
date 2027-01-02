import { panic, Result } from "better-result";
import { parseEventLogs } from "viem";
import type { Address, Hash } from "viem";
import type { GhostClientData } from "../client/create-ghost-client.ts";
import { toPublicClient, toWalletClient } from "../client/viem-clients.ts";
import { walletAccount } from "../client/wallet-account.ts";
import { ghostPassAbi } from "../contracts/ghost-pass-abi.ts";
import { revertReason } from "../contracts/revert-reason.ts";
import { AppChangeFailedError } from "../errors/app-change-failed-error.ts";
import { AppChangeRejectedError } from "../errors/app-change-rejected-error.ts";
import type { NoWalletAccountError } from "../errors/no-wallet-account-error.ts";
import { toChainError } from "../errors/to-chain-error.ts";
import type { ChainError } from "../errors/to-chain-error.ts";
import { throwOnError } from "../shell/throw-on-error.ts";
import type { AppChangePlan } from "./prepare-app-change.ts";

export type SubmitAppChangeParameters = AppChangePlan;

export type SubmitAppChangeReturnType = {
  readonly appId: number;
  readonly nonce: bigint;
  readonly feeRecipient: Address;
  readonly feeBps: number;
  readonly feeEffectiveAt: bigint;
  readonly transactionHash: Hash;
  readonly blockNumber: bigint;
};

export type SubmitAppChangeErrorType =
  | AppChangeFailedError
  | AppChangeRejectedError
  | ChainError
  | NoWalletAccountError;

type ChangedEvent = {
  readonly ghostPass: Address;
  readonly appId: bigint;
  readonly nonce: bigint;
  readonly feeRecipient: Address;
  readonly feeBps: number;
  readonly feeEffectiveAt: bigint;
};

type Receipt = {
  readonly status: "success" | "reverted";
  readonly transactionHash: Hash;
  readonly blockNumber: bigint;
  readonly changes: ReadonlyArray<ChangedEvent>;
};

const toSendError = (cause: unknown): AppChangeRejectedError | ChainError => {
  const reason = revertReason(cause);
  return reason === undefined
    ? toChainError(cause)
    : new AppChangeRejectedError({
        reason,
        message: `GhostPass refuses this App change (${reason}). No transaction was sent. Prepare the change again.`,
        cause,
      });
};

const sendChange = (
  client: GhostClientData,
  plan: SubmitAppChangeParameters,
  account: Address,
): Promise<Result<Hash, AppChangeRejectedError | ChainError>> =>
  Result.tryPromise({
    try: async () => {
      const { request } = await toPublicClient(client).simulateContract({
        account,
        address: plan.ghostPass,
        abi: ghostPassAbi,
        functionName: "changeApp",
        args: [
          BigInt(plan.appId),
          plan.nonce,
          plan.feeRecipient,
          plan.feeBps,
          plan.publicKey,
          plan.signature,
        ],
      });
      return toWalletClient(client, account).writeContract(request);
    },
    catch: toSendError,
  });

const waitForReceipt = (
  client: GhostClientData,
  transactionHash: Hash,
): Promise<Result<Receipt, ChainError>> =>
  Result.tryPromise({
    try: () =>
      toPublicClient(client)
        .waitForTransactionReceipt({ hash: transactionHash })
        .then((receipt): Receipt => ({
          status: receipt.status,
          transactionHash: receipt.transactionHash,
          blockNumber: receipt.blockNumber,
          changes: parseEventLogs({
            abi: ghostPassAbi,
            eventName: "AppChanged",
            logs: receipt.logs,
          }).map((log) => ({ ghostPass: log.address, ...log.args })),
        })),
    catch: toChainError,
  });

const failed = (transactionHash: Hash, reason: string): AppChangeFailedError =>
  new AppChangeFailedError({
    transactionHash,
    message: `The App change transaction ${transactionHash} ${reason}. The App did not change.`,
  });

const toAppId = (appId: bigint): number =>
  appId <= BigInt(Number.MAX_SAFE_INTEGER)
    ? Number(appId)
    : panic(`GhostPass returned the App ID ${appId}, which is larger than a safe integer.`);

const changedApp = (
  plan: SubmitAppChangeParameters,
  receipt: Receipt,
): Result<SubmitAppChangeReturnType, AppChangeFailedError> => {
  if (receipt.status !== "success") {
    return Result.err(failed(receipt.transactionHash, "reverted"));
  }
  const event = receipt.changes.find(
    (change) =>
      change.ghostPass.toLowerCase() === plan.ghostPass.toLowerCase() &&
      change.appId === BigInt(plan.appId),
  );
  return event === undefined
    ? Result.err(failed(receipt.transactionHash, "has no AppChanged event"))
    : Result.ok({
        appId: toAppId(event.appId),
        nonce: event.nonce,
        feeRecipient: event.feeRecipient,
        feeBps: event.feeBps,
        feeEffectiveAt: event.feeEffectiveAt,
        transactionHash: receipt.transactionHash,
        blockNumber: receipt.blockNumber,
      });
};

const submit = async (
  client: GhostClientData,
  plan: SubmitAppChangeParameters,
): Promise<Result<SubmitAppChangeReturnType, SubmitAppChangeErrorType>> =>
  Result.gen(async function* () {
    const account = yield* Result.await(walletAccount(client, plan.account));
    const transactionHash = yield* Result.await(sendChange(client, plan, account));
    const receipt = yield* Result.await(waitForReceipt(client, transactionHash));
    return changedApp(plan, receipt);
  });

export const submitAppChange: (
  client: GhostClientData,
  plan: SubmitAppChangeParameters,
) => Promise<SubmitAppChangeReturnType> = throwOnError(submit);
