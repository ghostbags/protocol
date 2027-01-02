import { TaggedError } from "better-result";

export class InvalidGhostAccountCallError extends TaggedError("InvalidGhostAccountCallError")<{
  field: string;
  message: string;
}> {}
