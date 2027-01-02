import { TaggedError } from "better-result";

export class E2eStepError extends TaggedError("E2eStepError")<{
  message: string;
  cause: unknown;
}> {}

export const stepFailed = (message: string, cause?: unknown): E2eStepError =>
  new E2eStepError({ message, cause });
