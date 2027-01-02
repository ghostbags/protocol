import { TaggedError } from "better-result";

export class NoteNotInTreeError extends TaggedError("NoteNotInTreeError")<{
  leafIndex: number;
  message: string;
}> {}
