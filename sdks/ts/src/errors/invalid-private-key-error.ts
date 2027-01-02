import { TaggedError } from "better-result";

export class InvalidPrivateKeyError extends TaggedError("InvalidPrivateKeyError")<{
  message: string;
}> {}
