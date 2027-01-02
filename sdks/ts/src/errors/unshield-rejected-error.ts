import { TaggedError } from "better-result";
import type { Hex } from "viem";

export class UnshieldRejectedError extends TaggedError("UnshieldRejectedError")<{
  proofHash: Hex;
  code: string;
  message: string;
}> {}
