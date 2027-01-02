import { TaggedError } from "better-result";

export class InvalidIndexerNotesError extends TaggedError("InvalidIndexerNotesError")<{
  reason: "page" | "root" | "unknown-root";
  message: string;
}> {}
