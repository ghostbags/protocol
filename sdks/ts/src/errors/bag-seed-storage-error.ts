import { TaggedError } from "better-result";

export class BagSeedStorageError extends TaggedError("BagSeedStorageError")<{
  key: string;
  operation: "read" | "write";
  message: string;
  cause: unknown;
}> {}
