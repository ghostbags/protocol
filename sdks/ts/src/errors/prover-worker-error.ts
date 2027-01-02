import { TaggedError } from "better-result";

export class ProverWorkerError extends TaggedError("ProverWorkerError")<{
  message: string;
  cause?: unknown;
}> {}
