import { TaggedError } from "better-result";

export class ShieldRejectedError extends TaggedError("ShieldRejectedError")<{
  reason: string;
  message: string;
  cause: unknown;
}> {}
