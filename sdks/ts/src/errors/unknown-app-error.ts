import { TaggedError } from "better-result";

export class UnknownAppError extends TaggedError("UnknownAppError")<{
  appId: number;
  message: string;
}> {}
