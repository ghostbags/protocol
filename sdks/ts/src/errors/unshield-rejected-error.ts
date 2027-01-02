import { TaggedError } from "better-result";

export class UnshieldRejectedError extends TaggedError("UnshieldRejectedError")<{
  reason: string;
  message: string;
}> {}
