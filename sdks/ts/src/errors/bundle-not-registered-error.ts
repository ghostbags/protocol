import { TaggedError } from "better-result";

export class BundleNotRegisteredError extends TaggedError("BundleNotRegisteredError")<{
  ghostAddress: string;
  commitment: `0x${string}`;
  message: string;
}> {}
