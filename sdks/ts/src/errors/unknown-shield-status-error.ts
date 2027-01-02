import { TaggedError } from "better-result";

export class UnknownShieldStatusError extends TaggedError("UnknownShieldStatusError")<{
  shieldId: bigint;
  code: number;
  message: string;
}> {}
