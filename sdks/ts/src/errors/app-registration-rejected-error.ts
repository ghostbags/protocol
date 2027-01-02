import { TaggedError } from "better-result";

export class AppRegistrationRejectedError extends TaggedError("AppRegistrationRejectedError")<{
  reason: string;
  message: string;
  cause: unknown;
}> {}
