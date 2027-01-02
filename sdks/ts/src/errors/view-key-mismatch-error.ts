import { TaggedError } from "better-result";

export class ViewKeyMismatchError extends TaggedError("ViewKeyMismatchError")<{
  field: "chainId" | "pool";
  message: string;
}> {}
