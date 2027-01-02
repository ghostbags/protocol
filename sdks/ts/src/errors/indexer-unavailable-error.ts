import { TaggedError } from "better-result";

export class IndexerUnavailableError extends TaggedError("IndexerUnavailableError")<{
  cause: unknown;
  message: string;
}> {}
