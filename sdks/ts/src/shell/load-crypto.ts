import init from "@orbinum/crypto";
import { Result } from "better-result";
import { CryptoLoadError } from "../errors/crypto-load-error.ts";
import { throwOnError } from "./throw-on-error.ts";

export type LoadCryptoParameters = {
  readonly wasm?: Uint8Array | string;
};

export type LoadCryptoErrorType = CryptoLoadError;

export const loadCryptoResult = async (
  parameters: LoadCryptoParameters = {},
): Promise<Result<void, CryptoLoadError>> =>
  (
    await Result.tryPromise({
      try: () =>
        parameters.wasm === undefined ? init() : init({ module_or_path: parameters.wasm }),
      catch: (cause) =>
        new CryptoLoadError({
          message:
            "The @orbinum/crypto WASM module cannot be loaded. In Node.js, pass the bytes of @orbinum/crypto/orbinum_crypto_bg.wasm as wasm. In a browser, check that the bundler serves the .wasm file.",
          cause,
        }),
    })
  ).map(() => undefined);

export const loadCrypto: (parameters?: LoadCryptoParameters) => Promise<void> =
  throwOnError(loadCryptoResult);
