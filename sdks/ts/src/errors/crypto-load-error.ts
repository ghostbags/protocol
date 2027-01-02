import { TaggedError } from "better-result";

export class CryptoLoadError extends TaggedError("CryptoLoadError")<{
  message: string;
  cause: unknown;
}> {}
