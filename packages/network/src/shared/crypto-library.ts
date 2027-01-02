import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { initSync } from "@orbinum/crypto";
import { Result, TaggedError } from "better-result";

export class CryptoLibraryLoadError extends TaggedError("CryptoLibraryLoadError")<{
  message: string;
  cause: unknown;
}> {}

const WASM_MODULE = "@orbinum/crypto/orbinum_crypto_bg.wasm";

export const loadCryptoLibrary = (): Promise<Result<void, CryptoLibraryLoadError>> =>
  Result.tryPromise({
    try: async () => {
      const wasm = await readFile(createRequire(import.meta.url).resolve(WASM_MODULE));
      initSync({ module: wasm });
    },
    catch: (cause) =>
      new CryptoLibraryLoadError({
        message: `The service cannot load the ${WASM_MODULE} module.`,
        cause,
      }),
  });
