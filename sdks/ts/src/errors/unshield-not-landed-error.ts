import { TaggedError } from "better-result";

export class UnshieldNotLandedError extends TaggedError("UnshieldNotLandedError")<{
  proofHash: `0x${string}`;
  message: string;
}> {}
