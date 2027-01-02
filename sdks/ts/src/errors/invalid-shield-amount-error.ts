import { TaggedError } from "better-result";

export class InvalidShieldAmountError extends TaggedError("InvalidShieldAmountError")<{
  amount: bigint;
  message: string;
}> {}
