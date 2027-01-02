import { TaggedError } from "better-result";

export class BagSeedNotFoundError extends TaggedError("BagSeedNotFoundError")<{
  key: string;
  message: string;
}> {}
