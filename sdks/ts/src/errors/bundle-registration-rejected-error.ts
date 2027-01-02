import { TaggedError } from "better-result";

export class BundleRegistrationRejectedError extends TaggedError(
  "BundleRegistrationRejectedError",
)<{
  reason: string;
  cause: unknown;
  message: string;
}> {}
