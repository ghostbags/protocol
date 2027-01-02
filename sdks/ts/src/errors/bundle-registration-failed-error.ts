import { TaggedError } from "better-result";

export class BundleRegistrationFailedError extends TaggedError("BundleRegistrationFailedError")<{
  transactionHash: `0x${string}`;
  message: string;
}> {}
