import { Result } from "better-result";
import { isAddressEqual, parseEventLogs } from "viem";
import type { Hash } from "viem";
import type { GhostClientData } from "../client/create-ghost-client.ts";
import { toPublicClient, toWalletClient } from "../client/viem-clients.ts";
import { ghostPoolAbi } from "../contracts/ghost-pool-abi.ts";
import { toRefundError } from "../contracts/refund-error.ts";
import { RefundFailedError } from "../errors/refund-failed-error.ts";
import type { RefundNotAvailableError } from "../errors/refund-not-available-error.ts";
import type { RefundRejectedError } from "../errors/refund-rejected-error.ts";
import { toChainError } from "../errors/to-chain-error.ts";
import type { ChainError } from "../errors/to-chain-error.ts";
import { throwOnError } from "../shell/throw-on-error.ts";
import type { RefundPlan } from "./prepare-refund.ts";

export type SubmitRefundParameters = RefundPlan;

export type SubmitRefundReturnType = {
  readonly shieldId: bigint;
  readonly amount: bigint;
  readonly transactionHash: Hash;
  readonly blockNumber: bigint;
};

export type SubmitRefundErrorType =
  | ChainError
  | RefundFailedError
  | RefundNotAvailableError
  | RefundRejectedError;

type Receipt = {
  readonly status: "success" | "reverted";
  readonly transactionHash: Hash;
  readonly blockNumber: bigint;
  readonly refundedAmount: bigint | undefined;
};

const sendRefund = (
  client: GhostClientData,
  plan: SubmitRefundParameters,
): Promise<Result<Hash, RefundNotAvailableError | RefundRejectedError | ChainError>> =>
  Result.tryPromise({
    try: async () => {
      const { request } = await toPublicClient(client).simulateContract({
        account: plan.account,
        address: plan.pool,
        abi: ghostPoolAbi,
        functionName: "refund",
        args: [plan.shieldId],
      });
      return toWalletClient(client, plan.account).writeContract(request);
    },
    catch: toRefundError(plan.shieldId),
  });

const waitForReceipt = (
  client: GhostClientData,
  plan: SubmitRefundParameters,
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
          refundedAmount: parseEventLogs({
            abi: ghostPoolAbi,
            eventName: "ShieldRefunded",
            logs: receipt.logs,
          }).find(
            (log) => isAddressEqual(log.address, plan.pool) && log.args.shieldId === plan.shieldId,
          )?.args.amount,
        })),
    catch: toChainError,
  });

const refunded = (
  plan: SubmitRefundParameters,
  receipt: Receipt,
): Result<SubmitRefundReturnType, RefundFailedError> =>
  receipt.status === "success" && receipt.refundedAmount !== undefined
    ? Result.ok({
        shieldId: plan.shieldId,
        amount: receipt.refundedAmount,
        transactionHash: receipt.transactionHash,
        blockNumber: receipt.blockNumber,
      })
    : Result.err(
        new RefundFailedError({
          shieldId: plan.shieldId,
          transactionHash: receipt.transactionHash,
          message: `The Refund transaction ${receipt.transactionHash} of shield ${plan.shieldId} ${receipt.status === "success" ? "has no ShieldRefunded event" : "reverted"}. Read the shield status, then try again.`,
        }),
      );

const submit = async (
  client: GhostClientData,
  plan: SubmitRefundParameters,
): Promise<Result<SubmitRefundReturnType, SubmitRefundErrorType>> =>
  Result.gen(async function* () {
    const hash = yield* Result.await(sendRefund(client, plan));
    const receipt = yield* Result.await(waitForReceipt(client, plan, hash));
    return refunded(plan, receipt);
  });

export const submitRefund: (
  client: GhostClientData,
  plan: SubmitRefundParameters,
) => Promise<SubmitRefundReturnType> = throwOnError(submit);
