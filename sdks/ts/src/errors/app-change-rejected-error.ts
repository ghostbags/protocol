import { TaggedError } from "better-result";

export class AppChangeRejectedError extends TaggedError("AppChangeRejectedError")<{
  reason: string;
  message: string;
  cause: unknown;
}> {}
