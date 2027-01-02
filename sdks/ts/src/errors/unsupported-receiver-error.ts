import { TaggedError } from "better-result";

export class UnsupportedReceiverError extends TaggedError("UnsupportedReceiverError")<{
  to: string;
  message: string;
}> {}
