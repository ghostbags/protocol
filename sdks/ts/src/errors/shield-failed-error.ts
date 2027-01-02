import { TaggedError } from "better-result";

export class ShieldFailedError extends TaggedError("ShieldFailedError")<{
  transactionHash: `0x${string}`;
  message: string;
}> {}
