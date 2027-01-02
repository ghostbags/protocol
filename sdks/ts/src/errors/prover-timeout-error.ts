import { TaggedError } from "better-result";

export class ProverTimeoutError extends TaggedError("ProverTimeoutError")<{
  timeoutMs: number;
  message: string;
}> {}
