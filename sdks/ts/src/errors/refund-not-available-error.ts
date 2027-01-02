import { TaggedError } from "better-result";

export class RefundNotAvailableError extends TaggedError("RefundNotAvailableError")<{
  shieldId: bigint;
  availableAt: bigint;
  message: string;
  cause: unknown;
}> {}
