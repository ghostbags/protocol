import { TaggedError } from "better-result";

export class InvalidAppChangeError extends TaggedError("InvalidAppChangeError")<{
  field: string;
  message: string;
}> {}
