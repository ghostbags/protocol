import { Result } from "better-result";
import { parseEventLogs } from "viem";
import type { Address, Hash } from "viem";
import type { GhostClientData } from "../client/create-ghost-client.ts";
import { toPublicClient, toWalletClient } from "../client/viem-clients.ts";
import { walletAccount } from "../client/wallet-account.ts";
import { erc20Abi } from "../contracts/erc20-abi.ts";
import { ghostPoolAbi } from "../contracts/ghost-pool-abi.ts";
import { revertReason } from "../contracts/revert-reason.ts";
import type { NoWalletAccountError } from "../errors/no-wallet-account-error.ts";
import { ShieldFailedError } from "../errors/shield-failed-error.ts";
import { ShieldRejectedError } from "../errors/shield-rejected-error.ts";
import { toChainError } from "../errors/to-chain-error.ts";
import type { ChainError } from "../errors/to-chain-error.ts";
import { throwOnError } from "../shell/throw-on-error.ts";
import type { ShieldPlan } from "./prepare-shield.ts";

export type SubmitShieldParameters = ShieldPlan;

export type SubmitShieldReturnType = {
  readonly shieldId: bigint;
  readonly transactionHash: Hash;
  readonly blockNumber: bigint;
  readonly approvalTransactionHash: Hash | undefined;
};

export type SubmitShieldErrorType =
  | ChainError
  | NoWalletAccountError
  | ShieldFailedError
  | ShieldRejectedError;

type QueuedEvent = { readonly pool: Address; readonly shieldId: bigint };

type Receipt = {
  readonly status: "success" | "reverted";
  readonly transactionHash: Hash;
  readonly blockNumber: bigint;
  readonly queued: ReadonlyArray<QueuedEvent>;
};

const toSendError = (cause: unknown): ShieldRejectedError | ChainError => {
  const reason = revertReason(cause);
  return reason === undefined
    ? toChainError(cause)
    : new ShieldRejectedError({
        reason,
        message: `The Shield was refused (${reason}) before it was sent. Prepare the Shield again.`,
        cause,
      });
};

const failed = (transactionHash: Hash, reason: string): ShieldFailedError =>
  new ShieldFailedError({
    transactionHash,
    message: `The transaction ${transactionHash} ${reason}. No Shield was queued.`,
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
          queued: parseEventLogs({
            abi: ghostPoolAbi,
            eventName: "ShieldQueued",
            logs: receipt.logs,
          }).map((log) => ({ pool: log.address, shieldId: log.args.shieldId })),
        })),
    catch: toChainError,
  });

const allowance = (
  client: GhostClientData,
  plan: SubmitShieldParameters,
  account: Address,
): Promise<Result<bigint, ChainError>> =>
  Result.tryPromise({
    try: () =>
      toPublicClient(client).readContract({
        address: plan.token,
        abi: erc20Abi,
        functionName: "allowance",
        args: [account, plan.pool],
      }),
    catch: toChainError,
  });

const sendApproval = (
  client: GhostClientData,
  plan: SubmitShieldParameters,
  account: Address,
): Promise<Result<Hash, ShieldRejectedError | ChainError>> =>
  Result.tryPromise({
    try: async () => {
      const { request } = await toPublicClient(client).simulateContract({
        account,
        address: plan.token,
        abi: erc20Abi,
        functionName: "approve",
        args: [plan.pool, plan.amount],
      });
      return toWalletClient(client, account).writeContract(request);
    },
    catch: toSendError,
  });

const approveIfNeeded = async (
  client: GhostClientData,
  plan: SubmitShieldParameters,
  account: Address,
): Promise<Result<Hash | undefined, SubmitShieldErrorType>> =>
  Result.gen(async function* () {
    const allowed = yield* Result.await(allowance(client, plan, account));
    if (allowed >= plan.amount) {
      return Result.ok(undefined);
    }
    const hash = yield* Result.await(sendApproval(client, plan, account));
    const receipt = yield* Result.await(waitForReceipt(client, hash));
    return receipt.status === "success"
      ? Result.ok(hash)
      : Result.err(failed(hash, "approved the token for the Pool, but it reverted"));
  });

const sendShield = (
  client: GhostClientData,
  plan: SubmitShieldParameters,
  account: Address,
): Promise<Result<Hash, ShieldRejectedError | ChainError>> =>
  Result.tryPromise({
    try: async () => {
      const { request } = await toPublicClient(client).simulateContract({
        account,
        address: plan.pool,
        abi: ghostPoolAbi,
        functionName: "shield",
        args: [
          plan.token,
          plan.amount,
          plan.hiddenOwner,
          BigInt(plan.appId),
          plan.maxAppFeeBps,
          plan.memo,
        ],
      });
      return toWalletClient(client, account).writeContract(request);
    },
    catch: toSendError,
  });

const APPROVAL_READ_ATTEMPTS = 10;
const APPROVAL_READ_MS = 1000;

const isOldAllowance = (sent: Result<Hash, ShieldRejectedError | ChainError>): boolean =>
  sent.isErr() &&
  sent.error._tag === "ShieldRejectedError" &&
  sent.error.reason === "TokenTransferFailed";

const sendShieldAfter = async (
  client: GhostClientData,
  plan: SubmitShieldParameters,
  account: Address,
  approval: Hash | undefined,
): Promise<Result<Hash, ShieldRejectedError | ChainError>> => {
  let sent = await sendShield(client, plan, account);
  for (
    let attempt = 0;
    approval !== undefined && attempt < APPROVAL_READ_ATTEMPTS && isOldAllowance(sent);
    attempt++
  ) {
    await client.sleep(APPROVAL_READ_MS);
    sent = await sendShield(client, plan, account);
  }
  return sent;
};

const queuedShield = (
  plan: SubmitShieldParameters,
  receipt: Receipt,
  approvalTransactionHash: Hash | undefined,
): Result<SubmitShieldReturnType, ShieldFailedError> => {
  if (receipt.status !== "success") {
    return Result.err(failed(receipt.transactionHash, "reverted"));
  }
  const event = receipt.queued.find(
    (queued) => queued.pool.toLowerCase() === plan.pool.toLowerCase(),
  );
  return event === undefined
    ? Result.err(failed(receipt.transactionHash, "has no ShieldQueued event"))
    : Result.ok({
        shieldId: event.shieldId,
        transactionHash: receipt.transactionHash,
        blockNumber: receipt.blockNumber,
        approvalTransactionHash,
      });
};

const submit = async (
  client: GhostClientData,
  plan: SubmitShieldParameters,
): Promise<Result<SubmitShieldReturnType, SubmitShieldErrorType>> =>
  Result.gen(async function* () {
    const account = yield* Result.await(walletAccount(client, plan.account));
    const approval = yield* Result.await(approveIfNeeded(client, plan, account));
    const hash = yield* Result.await(sendShieldAfter(client, plan, account, approval));
    const receipt = yield* Result.await(waitForReceipt(client, hash));
    return queuedShield(plan, receipt, approval);
  });

export const submitShield: (
  client: GhostClientData,
  plan: SubmitShieldParameters,
) => Promise<SubmitShieldReturnType> = throwOnError(submit);
