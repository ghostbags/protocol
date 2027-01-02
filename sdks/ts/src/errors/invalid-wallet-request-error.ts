import { TaggedError } from "better-result";

export class InvalidWalletRequestError extends TaggedError("InvalidWalletRequestError")<{
  method: string;
  message: string;
}> {}
