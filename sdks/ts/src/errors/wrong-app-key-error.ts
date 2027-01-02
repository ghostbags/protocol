import { TaggedError } from "better-result";

export class WrongAppKeyError extends TaggedError("WrongAppKeyError")<{
  appId: number;
  message: string;
}> {}
