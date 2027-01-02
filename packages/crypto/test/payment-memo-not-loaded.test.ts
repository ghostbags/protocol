import { readFileSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";
import {
  HANDSHAKE_MEMO_FORMAT,
  HANDSHAKE_MEMO_LENGTH,
  openHandshakeMemo,
  openSentHandshake,
  outgoingMemoTag,
  parseBundleCommitmentVectors,
  sealHandshakeMemo,
  sealTaggedMemo,
} from "../src/index.ts";

const VECTORS_DIR = new URL("../../../vectors/", import.meta.url);

const receiver = () =>
  parseBundleCommitmentVectors(
    readFileSync(new URL("bundle-commitments.json", VECTORS_DIR), "utf8"),
  ).match({
    ok: (vectors) => vectors[0] ?? expect.fail("no bundle commitment vector"),
    err: (error) => expect.fail(error.message),
  });

const NOTE = { value: 1n, asset: 1, blinding: "00".repeat(48) };

describe("payment memos before the @orbinum/crypto WASM module is loaded", () => {
  it("give a CryptoNotLoadedError", () => {
    const seed = new Uint8Array(32).fill(0x11);
    const memo = Uint8Array.from({ length: HANDSHAKE_MEMO_LENGTH }, (_, at) =>
      at === 0 ? HANDSHAKE_MEMO_FORMAT : 0,
    );
    const { ghostAddress, keyBundle } = receiver();
    const results = [
      sealHandshakeMemo({
        bag: { seed },
        outgoingIndex: 0,
        receiver: { ghostAddress, keyBundle },
        note: NOTE,
      }),
      sealTaggedMemo({ channel: "11".repeat(32), messageNumber: 1, note: NOTE }),
      openHandshakeMemo({
        bag: { seed, owner: "00".repeat(48) },
        memo,
        commitment: "00".repeat(48),
      }),
      openSentHandshake({ bag: { seed }, outgoingIndex: 0, memo }),
      outgoingMemoTag({ seed }, 0),
    ];

    results.forEach((result) => {
      expect(result.isErr() && result.error).toMatchObject({ _tag: "CryptoNotLoadedError" });
    });
  });
});
