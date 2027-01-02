import type { Result } from "better-result";
import { TaggedError } from "better-result";
import type { Address, Hex } from "viem";
import { oneAtATime } from "../shared/one-at-a-time.ts";
import type { PendingResult } from "../shared/pending-result.ts";
import type { NoPoolFunctionError } from "./calls.ts";

export type Sent = {
  readonly txHash: Hex;
};

export class SendTransactionError extends TaggedError("SendTransactionError")<{
  nonce: bigint;
  message: string;
  cause: unknown;
}> {}

export class SendRevertedError extends TaggedError("SendRevertedError")<{
  nonce: bigint;
  txHash: Hex;
  message: string;
}> {}

export type SendError = NoPoolFunctionError | SendTransactionError | SendRevertedError;

export type SendResult = (result: PendingResult) => Promise<Result<Sent, SendError>>;

export type SkipReason = "OtherPool" | "Landed";

export type ReceiveOutcome =
  | { readonly status: "sent"; readonly nonce: bigint; readonly txHash: Hex }
  | { readonly status: "skipped"; readonly nonce: bigint; readonly reason: SkipReason }
  | {
      readonly status: "failed";
      readonly nonce: bigint;
      readonly reason: SendError["_tag"];
      readonly message: string;
    };

export type Relayer = {
  readonly receive: (result: PendingResult) => Promise<ReceiveOutcome>;
  readonly retry: () => Promise<ReceiveOutcome | undefined>;
  readonly sent: () => number;
  readonly lastLandedNonce: () => bigint | undefined;
  readonly failing: () => boolean;
};

export type RelayerDeps = {
  readonly pool: Address;
  readonly send: SendResult;
};

const sameAddress = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

export const createRelayer = (deps: RelayerDeps): Relayer => {
  const exclusive = oneAtATime();
  let lastLanded: bigint | undefined;
  let retrying: PendingResult | undefined;
  let sent = 0;

  const skipReason = (result: PendingResult): SkipReason | undefined => {
    if (!sameAddress(result.fields.pool, deps.pool)) {
      return "OtherPool";
    }
    return lastLanded !== undefined && result.fields.nonce <= lastLanded ? "Landed" : undefined;
  };

  const land = (result: PendingResult, txHash: Hex): ReceiveOutcome => {
    sent += 1;
    lastLanded = result.fields.nonce;
    return { status: "sent", nonce: result.fields.nonce, txHash };
  };

  const fail = (result: PendingResult, error: Readonly<SendError>): ReceiveOutcome => {
    if (error._tag !== "NoPoolFunctionError") {
      retrying = result;
    }
    return {
      status: "failed",
      nonce: result.fields.nonce,
      reason: error._tag,
      message: error.message,
    };
  };

  const sendOnce = async (result: PendingResult): Promise<ReceiveOutcome> => {
    const reason = skipReason(result);
    if (reason !== undefined) {
      return { status: "skipped", nonce: result.fields.nonce, reason };
    }
    return (await deps.send(result)).match({
      ok: ({ txHash }): ReceiveOutcome => land(result, txHash),
      err: (error): ReceiveOutcome => fail(result, error),
    });
  };

  const dropLanded = (): void => {
    if (retrying !== undefined && skipReason(retrying) !== undefined) {
      retrying = undefined;
    }
  };

  const sendThenTrack = async (result: PendingResult): Promise<ReceiveOutcome> => {
    const outcome = await sendOnce(result);
    dropLanded();
    return outcome;
  };

  const retryFailed = (): Promise<ReceiveOutcome | undefined> => {
    const result = retrying;
    retrying = undefined;
    return result === undefined ? Promise.resolve(undefined) : sendThenTrack(result);
  };

  return {
    receive: (result) => exclusive(() => sendThenTrack(result)),
    retry: () => exclusive(retryFailed),
    sent: () => sent,
    lastLandedNonce: () => lastLanded,
    failing: () => retrying !== undefined,
  };
};
