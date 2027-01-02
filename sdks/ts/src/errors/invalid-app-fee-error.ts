import { TaggedError } from "better-result";

export class InvalidAppFeeError extends TaggedError("InvalidAppFeeError")<{
  feeBps: number;
  maxFeeBps: number;
  message: string;
}> {}
