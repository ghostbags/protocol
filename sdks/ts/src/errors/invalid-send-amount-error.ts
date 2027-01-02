import { TaggedError } from "better-result";

export class InvalidSendAmountError extends TaggedError("InvalidSendAmountError")<{
  amount: bigint;
  message: string;
}> {}
