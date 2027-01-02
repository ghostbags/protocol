import { panic, Result } from "better-result";
import { BaseError, ContractFunctionRevertedError, parseEventLogs } from "viem";
import type { Address, Hash } from "viem";
import type { GhostClientData } from "../client/create-ghost-client.ts";
import { toPublicClient, toWalletClient } from "../client/viem-clients.ts";
import { ghostPassAbi } from "../contracts/ghost-pass-abi.ts";
import { AppRegistrationFailedError } from "../errors/app-registration-failed-error.ts";
import { AppRegistrationRejectedError } from "../errors/app-registration-rejected-error.ts";
import { toChainError } from "../errors/to-chain-error.ts";
import type { ChainError } from "../errors/to-chain-error.ts";
import { throwOnError } from "../shell/throw-on-error.ts";
import type { RegisterAppPlan } from "./prepare-register-app.ts";

export type SubmitRegisterAppParameters = RegisterAppPlan;

export type SubmitRegisterAppReturnType = {
  readonly appId: number;
  readonly transactionHash: Hash;
  readonly blockNumber: bigint;
};

type Registration = { readonly ghostPass: Address; readonly appId: bigint };

type Receipt = {
  readonly status: "success" | "reverted";
  readonly transactionHash: Hash;
  readonly blockNumber: bigint;
  readonly registrations: ReadonlyArray<Registration>;
};

export type SubmitRegisterAppErrorType =
  | AppRegistrationFailedError
  | AppRegistrationRejectedError
  | ChainError;

const revertReason = (cause: unknown): string | undefined => {
  const reverted =
    cause instanceof BaseError
      ? cause.walk((inner) => inner instanceof ContractFunctionRevertedError)
      : null;
  return reverted instanceof ContractFunctionRevertedError
    ? (reverted.data?.errorName ?? reverted.reason ?? "unknown")
    : undefined;
};

const toSendError = (cause: unknown): AppRegistrationRejectedError | ChainError => {
  const reason = revertReason(cause);
  return reason === undefined
    ? toChainError(cause)
    : new AppRegistrationRejectedError({
        reason,
        message: `GhostPass refuses this App registration (${reason}). No transaction was sent. Prepare the registration again.`,
        cause,
      });
};

const sendRegistration = (
  client: GhostClientData,
  plan: SubmitRegisterAppParameters,
): Promise<Result<Hash, AppRegistrationRejectedError | ChainError>> =>
  Result.tryPromise({
    try: async () => {
      const { request } = await toPublicClient(client).simulateContract({
        account: plan.account,
        address: plan.ghostPass,
        abi: ghostPassAbi,
        functionName: "registerApp",
        args: [plan.name, plan.feeRecipient, plan.feeBps, plan.publicKey, plan.signature],
      });
      return toWalletClient(client, plan.account).writeContract(request);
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
          registrations: parseEventLogs({
            abi: ghostPassAbi,
            eventName: "AppRegistered",
            logs: receipt.logs,
          }).map((log) => ({ ghostPass: log.address, appId: log.args.appId })),
        })),
    catch: toChainError,
  });

const failed = (transactionHash: Hash, reason: string): AppRegistrationFailedError =>
  new AppRegistrationFailedError({
    transactionHash,
    message: `The App registration transaction ${transactionHash} ${reason}. No App was registered.`,
  });

const toAppId = (appId: bigint): number =>
  appId <= BigInt(Number.MAX_SAFE_INTEGER)
    ? Number(appId)
    : panic(`GhostPass returned the App ID ${appId}, which is larger than a safe integer.`);

const registeredApp = (
  plan: SubmitRegisterAppParameters,
  receipt: Receipt,
): Result<SubmitRegisterAppReturnType, AppRegistrationFailedError> => {
  if (receipt.status !== "success") {
    return Result.err(failed(receipt.transactionHash, "reverted"));
  }
  const event = receipt.registrations.find(
    (registration) => registration.ghostPass.toLowerCase() === plan.ghostPass.toLowerCase(),
  );
  return event === undefined
    ? Result.err(failed(receipt.transactionHash, "has no AppRegistered event"))
    : Result.ok({
        appId: toAppId(event.appId),
        transactionHash: receipt.transactionHash,
        blockNumber: receipt.blockNumber,
      });
};

const submit = async (
  client: GhostClientData,
  plan: SubmitRegisterAppParameters,
): Promise<Result<SubmitRegisterAppReturnType, SubmitRegisterAppErrorType>> =>
  Result.gen(async function* () {
    const transactionHash = yield* Result.await(sendRegistration(client, plan));
    const receipt = yield* Result.await(waitForReceipt(client, transactionHash));
    return registeredApp(plan, receipt);
  });

export const submitRegisterApp: (
  client: GhostClientData,
  plan: SubmitRegisterAppParameters,
) => Promise<SubmitRegisterAppReturnType> = throwOnError(submit);
