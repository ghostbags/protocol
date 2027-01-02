import { TaggedError } from "better-result";

export class VerifierUnavailableError extends TaggedError("VerifierUnavailableError")<{
  cause: unknown;
  message: string;
}> {}
