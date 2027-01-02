import { TaggedError } from "better-result";
import type { Hex } from "viem";

export class MergedNoteNotFoundError extends TaggedError("MergedNoteNotFoundError")<{
  transactionHash: Hex;
  timeoutMs: number;
  message: string;
}> {}
