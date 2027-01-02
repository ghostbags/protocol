import { TaggedError } from "better-result";

export class GhostAccountFailedError extends TaggedError("GhostAccountFailedError")<{
  transactionHash: `0x${string}`;
  message: string;
}> {}
