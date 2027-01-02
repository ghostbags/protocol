import { TaggedError } from "better-result";

export class NoSpendingKeyError extends TaggedError("NoSpendingKeyError")<{
  message: string;
}> {}
