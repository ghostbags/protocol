import { TaggedError } from "better-result";

export class AppRegistrationFailedError extends TaggedError("AppRegistrationFailedError")<{
  transactionHash: `0x${string}`;
  message: string;
}> {}
