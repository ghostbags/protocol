import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { initSync } from "@orbinum/crypto";
import { hexToBytes } from "viem";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import { openBag, openHandshakeNote, parsePaymentMemoVectors } from "../src/index.ts";
import type { PaymentMemoVector } from "../src/index.ts";

const VECTOR_FILE = new URL("../../../vectors/payment-memos.json", import.meta.url);

beforeAll(() => {
  const require = createRequire(import.meta.url);
  initSync({ module: readFileSync(require.resolve("@orbinum/crypto/orbinum_crypto_bg.wasm")) });
});

const vectors = (): ReadonlyArray<PaymentMemoVector> =>
  parsePaymentMemoVectors(readFileSync(VECTOR_FILE, "utf8")).match({
    ok: (parsed) => parsed,
    err: (error) => expect.fail(error.message),
  });

const handshakes = () => vectors().filter((vector) => vector.format === "handshake");

const openVector = (vector: PaymentMemoVector, changes: Partial<PaymentMemoVector> = {}) => {
  const used = { ...vector, ...changes };
  return openHandshakeNote({
    owner: used.receiverOwner,
    channel: used.channel,
    memo: hexToBytes(used.memo),
    commitment: used.commitment,
  }).unwrap();
};

describe("openHandshakeNote", () => {
  it.each(handshakes().map((vector) => [vector.name, vector] as const))(
    "opens the note of a handshake with only the channel key it opened: %s",
    (_, vector) => {
      expect(openVector(vector)).toStrictEqual({
        status: "opened",
        note: { value: BigInt(vector.value), asset: vector.asset, blinding: vector.blinding },
      });
    },
  );

  it("does not open a handshake with the key of another channel", () => {
    const [first, second] = handshakes();
    const other = second ?? expect.fail("no second handshake vector");

    expect(openVector(first ?? other, { channel: other.channel })).toStrictEqual({
      status: "not-opened",
    });
  });

  it("does not open a tagged memo", () => {
    const tagged = vectors().find((vector) => vector.format === "tagged");

    expect(openVector(tagged ?? expect.fail("no tagged vector"))).toStrictEqual({
      status: "not-opened",
    });
  });

  it("gives wrong-commitment when the note does not belong to the owner", () => {
    const [vector] = handshakes();
    const other = openBag(new Uint8Array(32).fill(0x55)).unwrap();

    expect(
      openVector(vector ?? expect.fail("no handshake"), { receiverOwner: other.owner }),
    ).toMatchObject({
      status: "wrong-commitment",
    });
  });

  it("does not open a handshake with one changed byte in its header", () => {
    const [vector] = handshakes();
    const memo = hexToBytes((vector ?? expect.fail("no handshake")).memo);
    const changed = Uint8Array.from(memo).fill(memo[5] === 0 ? 1 : 0, 5, 6);

    expect(
      openHandshakeNote({
        owner: vector?.receiverOwner ?? "",
        channel: vector?.channel ?? "",
        memo: changed,
        commitment: vector?.commitment ?? "",
      }).unwrap(),
    ).toStrictEqual({ status: "not-opened" });
  });
});
