import type { Hash } from "viem";
import { GhostAccountFailedError } from "../errors/ghost-account-failed-error.ts";
import { GhostAccountRejectedError } from "../errors/ghost-account-rejected-error.ts";
import { toChainError } from "../errors/to-chain-error.ts";
import type { ChainError } from "../errors/to-chain-error.ts";
import { revertReason } from "./revert-reason.ts";

export type GhostAccountReceipt<Event> = {
  readonly status: "success" | "reverted";
  readonly transactionHash: Hash;
  readonly blockNumber: bigint;
  readonly events: ReadonlyArray<Event>;
};

export const toGhostAccountSendError =
  (action: string) =>
  (cause: unknown): GhostAccountRejectedError | ChainError => {
    const reason = revertReason(cause);
    return reason === undefined
      ? toChainError(cause)
      : new GhostAccountRejectedError({
          reason,
          message: `The ${action} would revert (${reason}). No transaction was sent. Prepare it again.`,
          cause,
        });
  };

export const ghostAccountFailed = (
  transactionHash: Hash,
  action: string,
  reason: string,
): GhostAccountFailedError =>
  new GhostAccountFailedError({
    transactionHash,
    message: `The ${action} transaction ${transactionHash} ${reason}.`,
  });
