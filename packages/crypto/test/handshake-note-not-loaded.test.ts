import { readFileSync } from "node:fs";
import { hexToBytes } from "viem";
import { describe, expect, it } from "vite-plus/test";
import { openHandshakeNote, parsePaymentMemoVectors } from "../src/index.ts";

const VECTOR_FILE = new URL("../../../vectors/payment-memos.json", import.meta.url);

describe("openHandshakeNote before the @orbinum/crypto WASM module is loaded", () => {
  it("gives a CryptoNotLoadedError for a handshake that it can decrypt", () => {
    const handshake = parsePaymentMemoVectors(readFileSync(VECTOR_FILE, "utf8"))
      .unwrap()
      .find((vector) => vector.format === "handshake");
    const vector = handshake ?? expect.fail("no handshake vector");

    const result = openHandshakeNote({
      owner: vector.receiverOwner,
      channel: vector.channel,
      memo: hexToBytes(vector.memo),
      commitment: vector.commitment,
    });

    expect(result.isErr() && result.error).toMatchObject({ _tag: "CryptoNotLoadedError" });
  });
});
