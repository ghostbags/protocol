import { TaggedError } from "better-result";

export class BagSeedExistsError extends TaggedError("BagSeedExistsError")<{
  key: string;
  message: string;
}> {}
