import { TaggedError } from "better-result";

export class WalletRejectedError extends TaggedError("WalletRejectedError")<{
  message: string;
  cause: unknown;
}> {}
