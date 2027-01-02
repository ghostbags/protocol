import { describe, expect, it } from "vite-plus/test";
import { EMPTY_LEAF, provePrivateSend } from "../src/index.ts";

const DIGEST = "01".repeat(48);

describe("provePrivateSend before the @orbinum/crypto WASM module is loaded", () => {
  it("gives a CryptoNotLoadedError", () => {
    const result = provePrivateSend({
      chainId: 1952n,
      pool: "0x5eed00000000000000000000000000000000a001",
      spendingKey: DIGEST,
      inputs: [
        {
          value: 10n,
          blinding: DIGEST,
          path: Array.from({ length: 20 }, () => ({ sibling: EMPTY_LEAF, right: false })),
        },
      ],
      outputs: [{ value: 9n, owner: DIGEST, blinding: DIGEST }],
      asset: 1,
      fee: 1n,
      memos: [new Uint8Array(101), new Uint8Array(101)],
      randomBytes: (length) => new Uint8Array(length).fill(7),
    });

    expect(result.isErr() && result.error).toMatchObject({ _tag: "CryptoNotLoadedError" });
  });
});
