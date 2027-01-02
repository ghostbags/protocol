import { describe, expect, it } from "vite-plus/test";
import { openBag } from "../src/index.ts";

describe("openBag before the @orbinum/crypto WASM module is loaded", () => {
  it("gives a CryptoNotLoadedError", () => {
    const result = openBag(new Uint8Array(32));

    expect(result.isErr() && result.error).toMatchObject({ _tag: "CryptoNotLoadedError" });
  });
});
