import { TaggedError } from "better-result";
import type { Hex } from "viem";

export class SendRejectedError extends TaggedError("SendRejectedError")<{
  proofHash: Hex;
  code: string;
  message: string;
}> {}
