import { TaggedError } from "better-result";

export class NoWalletAccountError extends TaggedError("NoWalletAccountError")<{
  message: string;
}> {}
