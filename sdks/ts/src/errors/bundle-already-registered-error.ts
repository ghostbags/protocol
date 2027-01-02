import { TaggedError } from "better-result";

export class BundleAlreadyRegisteredError extends TaggedError("BundleAlreadyRegisteredError")<{
  ghostAddress: string;
  blockNumber: bigint;
  message: string;
}> {}
