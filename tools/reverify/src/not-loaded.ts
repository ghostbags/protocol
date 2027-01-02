import { CryptoNotLoadedError } from "@ghostbags/crypto";
import { Result } from "better-result";

export const unlessNotLoaded = <T, F, E>(
  result: Result<T, E | CryptoNotLoadedError>,
  fallback: F,
): Result<T | F, CryptoNotLoadedError> =>
  result.match({
    ok: (value): Result<T | F, CryptoNotLoadedError> => Result.ok(value),
    err: (error): Result<T | F, CryptoNotLoadedError> =>
      error instanceof CryptoNotLoadedError ? Result.err(error) : Result.ok(fallback),
  });
