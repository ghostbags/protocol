import { TaggedError } from "better-result";

export class BundleNotFoundError extends TaggedError("BundleNotFoundError")<{
  ghostAddress: string;
  message: string;
}> {}
