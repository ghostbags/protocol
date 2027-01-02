import { TaggedError } from "better-result";
import type { Hex } from "viem";

export class UnshieldNotLandedError extends TaggedError("UnshieldNotLandedError")<{
  proofHash: Hex;
  status: "checking" | "signed" | "landed";
  timeoutMs: number;
  message: string;
}> {}
