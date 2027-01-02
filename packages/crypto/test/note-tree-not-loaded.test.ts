import { describe, expect, it } from "vite-plus/test";
import { EMPTY_LEAF, emptySubtrees, noteTree } from "../src/index.ts";

describe("the note tree before the @orbinum/crypto WASM module is loaded", () => {
  it("gives a CryptoNotLoadedError", () => {
    const empty = emptySubtrees();
    expect(empty.isErr() && empty.error).toMatchObject({ _tag: "CryptoNotLoadedError" });
    const built = noteTree([EMPTY_LEAF]);
    expect(built.isErr() && built.error).toMatchObject({ _tag: "CryptoNotLoadedError" });
  });
});
