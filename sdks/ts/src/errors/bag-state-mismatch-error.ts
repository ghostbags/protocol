import { TaggedError } from "better-result";

export class BagStateMismatchError extends TaggedError("BagStateMismatchError")<{
  field: "chainId" | "pool" | "owner";
  message: string;
}> {}
