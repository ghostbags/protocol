import { RefundNotAvailableError } from "../errors/refund-not-available-error.ts";
import { RefundRejectedError } from "../errors/refund-rejected-error.ts";
import { toChainError } from "../errors/to-chain-error.ts";
import type { ChainError } from "../errors/to-chain-error.ts";
import { revertArgs, revertReason } from "./revert-reason.ts";

export type RefundCallError = RefundNotAvailableError | RefundRejectedError | ChainError;

const availableAtOf = (cause: unknown): bigint => {
  const [, availableAt] = revertArgs(cause);
  return typeof availableAt === "bigint" ? availableAt : 0n;
};

export const toRefundError =
  (shieldId: bigint) =>
  (cause: unknown): RefundCallError => {
    const reason = revertReason(cause);
    if (reason === undefined) {
      return toChainError(cause);
    }
    if (reason === "RefundNotAvailable") {
      const availableAt = availableAtOf(cause);
      return new RefundNotAvailableError({
        shieldId,
        availableAt,
        message: `Shield ${shieldId} can get a Refund from ${new Date(Number(availableAt) * 1000).toISOString()}, when the refund delay ends. No transaction was sent.`,
        cause,
      });
    }
    return new RefundRejectedError({
      shieldId,
      reason,
      message: `GhostPool refuses the Refund of shield ${shieldId} (${reason}). No transaction was sent.`,
      cause,
    });
  };
