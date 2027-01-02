import { TaggedError } from "better-result";

export class RefundRejectedError extends TaggedError("RefundRejectedError")<{
  shieldId: bigint;
  reason: string;
  message: string;
  cause: unknown;
}> {}
