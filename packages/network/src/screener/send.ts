import { Result } from "better-result";
import type { Address, LocalAccount } from "viem";
import { createWalletClient, http, publicActions } from "viem";
import type { ScreeningPlan } from "./batches.ts";
import { revertName, SCREENING_POOL_ABI } from "./chain.ts";
import type { SendScreeningBatch } from "./pool.ts";
import { ScreeningRevertedError, ScreeningSendError } from "./pool.ts";

export type BatchSenderDeps = {
  readonly rpcUrl: string;
  readonly account: LocalAccount;
  readonly pool: Address;
};

const sendFailed = (plan: ScreeningPlan, cause: unknown): ScreeningSendError => {
  const reason = revertName(cause);
  return new ScreeningSendError({
    decision: plan.decision,
    shieldIds: plan.shieldIds,
    message:
      reason === undefined
        ? `The screener could not send the ${plan.decision} batch [${plan.shieldIds.join(", ")}]. The RPC did not answer or refused it.`
        : `The pool refuses the ${plan.decision} batch [${plan.shieldIds.join(", ")}] with ${reason}.`,
    cause,
  });
};

export const batchSender = (deps: BatchSenderDeps): SendScreeningBatch => {
  const client = createWalletClient({ account: deps.account, transport: http(deps.rpcUrl) }).extend(
    publicActions,
  );
  return (plan, signature) =>
    Result.gen(async function* () {
      const txHash = yield* Result.await(
        Result.tryPromise({
          try: () =>
            client.writeContract({
              account: deps.account,
              chain: null,
              address: deps.pool,
              abi: SCREENING_POOL_ABI,
              functionName: plan.decision,
              args: [[...plan.shieldIds], signature],
            }),
          catch: (cause) => sendFailed(plan, cause),
        }),
      );
      const receipt = yield* Result.await(
        Result.tryPromise({
          try: () => client.waitForTransactionReceipt({ hash: txHash }),
          catch: (cause) => sendFailed(plan, cause),
        }),
      );
      return receipt.status === "success"
        ? Result.ok({ txHash })
        : Result.err(
            new ScreeningRevertedError({
              decision: plan.decision,
              shieldIds: plan.shieldIds,
              txHash,
              message: `The ${plan.decision} transaction ${txHash} reverted.`,
            }),
          );
    });
};
