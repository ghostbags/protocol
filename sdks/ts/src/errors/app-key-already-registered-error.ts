import { TaggedError } from "better-result";

export class AppKeyAlreadyRegisteredError extends TaggedError("AppKeyAlreadyRegisteredError")<{
  appId: number;
  message: string;
}> {}
