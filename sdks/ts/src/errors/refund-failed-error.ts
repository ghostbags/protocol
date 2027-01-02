import { TaggedError } from "better-result";

export class RefundFailedError extends TaggedError("RefundFailedError")<{
  shieldId: bigint;
  transactionHash: `0x${string}`;
  message: string;
}> {}
