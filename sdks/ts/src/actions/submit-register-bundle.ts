import { Result } from "better-result";
import { parseEventLogs } from "viem";
import type { Address, Hash, Hex } from "viem";
import type { GhostClientData } from "../client/create-ghost-client.ts";
import { toPublicClient, toWalletClient } from "../client/viem-clients.ts";
import { walletAccount } from "../client/wallet-account.ts";
import { ghostDirectoryAbi } from "../contracts/ghost-directory-abi.ts";
import { revertReason } from "../contracts/revert-reason.ts";
import { BundleRegistrationFailedError } from "../errors/bundle-registration-failed-error.ts";
import { BundleRegistrationRejectedError } from "../errors/bundle-registration-rejected-error.ts";
import type { NoWalletAccountError } from "../errors/no-wallet-account-error.ts";
import { toChainError } from "../errors/to-chain-error.ts";
import type { ChainError } from "../errors/to-chain-error.ts";
import { throwOnError } from "../shell/throw-on-error.ts";
import type { RegisterBundlePlan } from "./prepare-register-bundle.ts";

export type SubmitRegisterBundleParameters = RegisterBundlePlan;

export type SubmitRegisterBundleReturnType = {
  readonly ghostAddress: string;
  readonly commitment: Hex;
  readonly transactionHash: Hash;
  readonly blockNumber: bigint;
};

export type SubmitRegisterBundleErrorType =
  | BundleRegistrationFailedError
  | BundleRegistrationRejectedError
  | ChainError
  | NoWalletAccountError;

type Registered = { readonly directory: Address; readonly commitment: Hex };

type Receipt = {
  readonly status: "success" | "reverted";
  readonly transactionHash: Hash;
  readonly blockNumber: bigint;
  readonly registered: ReadonlyArray<Registered>;
};

const toSendError = (cause: unknown): BundleRegistrationRejectedError | ChainError => {
  const reason = revertReason(cause);
  return reason === undefined
    ? toChainError(cause)
    : new BundleRegistrationRejectedError({
        reason,
        message: `GhostDirectory refuses this key bundle (${reason}). No transaction was sent.`,
        cause,
      });
};

const sendRegistration = (
  client: GhostClientData,
  plan: SubmitRegisterBundleParameters,
  account: Address,
): Promise<Result<Hash, BundleRegistrationRejectedError | ChainError>> =>
  Result.tryPromise({
    try: async () => {
      const { request } = await toPublicClient(client).simulateContract({
        account,
        address: plan.ghostDirectory,
        abi: ghostDirectoryAbi,
        functionName: "registerBundle",
        args: [plan.keyBundle],
      });
      return toWalletClient(client, account).writeContract(request);
    },
    catch: toSendError,
  });

const waitForReceipt = (
  client: GhostClientData,
  hash: Hash,
): Promise<Result<Receipt, ChainError>> =>
  Result.tryPromise({
    try: () =>
      toPublicClient(client)
        .waitForTransactionReceipt({ hash })
        .then((receipt): Receipt => ({
          status: receipt.status,
          transactionHash: receipt.transactionHash,
          blockNumber: receipt.blockNumber,
          registered: parseEventLogs({
            abi: ghostDirectoryAbi,
            eventName: "BundleRegistered",
            logs: receipt.logs,
          }).map((log) => ({ directory: log.address, commitment: log.args.commitment })),
        })),
    catch: toChainError,
  });

const failed = (transactionHash: Hash, reason: string): BundleRegistrationFailedError =>
  new BundleRegistrationFailedError({
    transactionHash,
    message: `The key bundle transaction ${transactionHash} ${reason}. The bundle was not registered.`,
  });

const registeredBundle = (
  plan: SubmitRegisterBundleParameters,
  receipt: Receipt,
): Result<SubmitRegisterBundleReturnType, BundleRegistrationFailedError> => {
  if (receipt.status !== "success") {
    return Result.err(failed(receipt.transactionHash, "reverted"));
  }
  const event = receipt.registered.find(
    (registered) =>
      registered.directory.toLowerCase() === plan.ghostDirectory.toLowerCase() &&
      registered.commitment === plan.commitment,
  );
  return event === undefined
    ? Result.err(failed(receipt.transactionHash, "has no BundleRegistered event"))
    : Result.ok({
        ghostAddress: plan.ghostAddress,
        commitment: plan.commitment,
        transactionHash: receipt.transactionHash,
        blockNumber: receipt.blockNumber,
      });
};

const submit = async (
  client: GhostClientData,
  plan: SubmitRegisterBundleParameters,
): Promise<Result<SubmitRegisterBundleReturnType, SubmitRegisterBundleErrorType>> =>
  Result.gen(async function* () {
    const account = yield* Result.await(walletAccount(client, plan.account));
    const hash = yield* Result.await(sendRegistration(client, plan, account));
    const receipt = yield* Result.await(waitForReceipt(client, hash));
    return registeredBundle(plan, receipt);
  });

export const submitRegisterBundle: (
  client: GhostClientData,
  plan: SubmitRegisterBundleParameters,
) => Promise<SubmitRegisterBundleReturnType> = throwOnError(submit);
