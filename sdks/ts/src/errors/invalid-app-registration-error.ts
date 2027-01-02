import { TaggedError } from "better-result";

export class InvalidAppRegistrationError extends TaggedError("InvalidAppRegistrationError")<{
  field: string;
  message: string;
}> {}
