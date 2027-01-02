import { Result } from "better-result";
import type { Hex, LocalAccount } from "viem";
import { createWalletClient, http, publicActions } from "viem";
import type { PendingResult } from "../shared/pending-result.ts";
import type { ResultCall } from "./calls.ts";
import type { SendResult } from "./relayer.ts";
import { SendRevertedError, SendTransactionError } from "./relayer.ts";

export type ChainSenderDeps = {
  readonly rpcUrl: string;
  readonly account: LocalAccount;
  readonly call: ResultCall;
};

const sendFailed = (result: PendingResult, step: string, cause: unknown): SendTransactionError =>
  new SendTransactionError({
    nonce: result.fields.nonce,
    message: `The relayer could not ${step} for the result with nonce ${result.fields.nonce}. The chain rejected it or the RPC did not answer.`,
    cause,
  });

const reverted = (result: PendingResult, txHash: Hex): SendRevertedError =>
  new SendRevertedError({
    nonce: result.fields.nonce,
    txHash,
    message: `The transaction ${txHash} for the result with nonce ${result.fields.nonce} reverted.`,
  });

export const chainSender = (deps: ChainSenderDeps): SendResult => {
  const client = createWalletClient({ account: deps.account, transport: http(deps.rpcUrl) }).extend(
    publicActions,
  );
  return (result) =>
    Result.gen(async function* () {
      const call = yield* deps.call(result);
      const txHash = yield* Result.await(
        Result.tryPromise({
          try: () =>
            client.sendTransaction({
              account: deps.account,
              chain: null,
              to: call.to,
              data: call.data,
            }),
          catch: (cause) => sendFailed(result, "send the transaction", cause),
        }),
      );
      const receipt = yield* Result.await(
        Result.tryPromise({
          try: () => client.waitForTransactionReceipt({ hash: txHash }),
          catch: (cause) => sendFailed(result, "get the receipt of the transaction", cause),
        }),
      );
      return receipt.status === "success"
        ? Result.ok({ txHash })
        : Result.err(reverted(result, txHash));
    });
};
