import { TaggedError } from "better-result";
import type { Hex } from "viem";

export class SendNotLandedError extends TaggedError("SendNotLandedError")<{
  proofHash: Hex;
  status: "checking" | "signed" | "landed";
  timeoutMs: number;
  message: string;
}> {}
