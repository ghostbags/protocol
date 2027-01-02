import { TaggedError } from "better-result";

export class GhostAccountRejectedError extends TaggedError("GhostAccountRejectedError")<{
  reason: string;
  message: string;
  cause: unknown;
}> {}
