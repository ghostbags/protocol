import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import {
  accountAddress,
  channelTags,
  initSync,
  noteCommitment,
  openHandshake,
  openOutgoing,
  openTagged,
  outgoingTag,
} from "@orbinum/crypto";
import { hexToBytes } from "viem";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import {
  formatVectorFile,
  fromOrbinumAddress,
  PAYMENT_MEMO_CASES,
  parsePaymentMemoVectors,
  paymentMemoVectorFile,
} from "../src/index.ts";
import type { PaymentMemoVector } from "../src/index.ts";

const VECTOR_FILE = new URL("../../../vectors/payment-memos.json", import.meta.url);

beforeAll(() => {
  const require = createRequire(import.meta.url);
  initSync({ module: readFileSync(require.resolve("@orbinum/crypto/orbinum_crypto_bg.wasm")) });
});

const readVectors = (): ReadonlyArray<PaymentMemoVector> => {
  const result = parsePaymentMemoVectors(readFileSync(VECTOR_FILE, "utf8"));
  return result.isErr() ? expect.fail(result.error.message) : result.value;
};

const named = (vectors: ReadonlyArray<PaymentMemoVector>) =>
  vectors.map((vector) => [vector.name, vector] as const);

const noteOf = (vector: PaymentMemoVector) => ({
  value: vector.value,
  asset: vector.asset,
  blinding: vector.blinding,
});

const handshakes = readVectors().filter((vector) => vector.format === "handshake");
const tagged = readVectors().filter((vector) => vector.format === "tagged");

describe("payment memo vectors", () => {
  it("is the output of the vector generator", () => {
    expect(readFileSync(VECTOR_FILE, "utf8")).toBe(
      formatVectorFile(paymentMemoVectorFile(PAYMENT_MEMO_CASES)),
    );
  });

  it("has handshake and tagged memos", () => {
    expect(handshakes.length).toBeGreaterThan(0);
    expect(tagged.length).toBeGreaterThan(0);
  });

  it.each(named(readVectors()))(
    "%s has the ghost address, the owner and the commitment of the receiver",
    (_name, vector) => {
      const account: unknown = JSON.parse(accountAddress(hexToBytes(vector.receiverSeed), 0));
      const address =
        typeof account === "object" && account !== null && "address" in account
          ? String(account.address)
          : expect.fail("no address");

      expect(fromOrbinumAddress(address).unwrap()).toBe(vector.receiverGhostAddress);
      expect(account).toMatchObject({ owner: vector.receiverOwner });
      expect(vector.commitment).toBe(
        noteCommitment(vector.value, vector.asset, vector.receiverOwner, vector.blinding),
      );
    },
  );

  it.each(named(handshakes))(
    "%s is a 1317-byte handshake that the receiver opens to the channel and the note",
    (_name, vector) => {
      const memo = hexToBytes(vector.memo);

      expect(memo).toHaveLength(1317);
      expect(memo[0]).toBe(0x12);
      expect(vector.messageNumber).toBe(0);
      expect(JSON.parse(openHandshake(hexToBytes(vector.receiverSeed), 0, memo) ?? "null")).toEqual(
        { channel: vector.channel, note: noteOf(vector) },
      );
    },
  );

  it.each(named(handshakes))(
    "%s has the outgoing tag of the sender, who opens it to the receiver owner",
    (_name, vector) => {
      const memo = hexToBytes(vector.memo);
      const seed = hexToBytes(vector.senderSeed);

      expect(vector.memoTag.slice(2)).toBe(outgoingTag(seed, 0, BigInt(vector.outgoingIndex)));
      expect(`0x${Buffer.from(memo.slice(1121, 1137)).toString("hex")}`).toBe(vector.memoTag);
      expect(
        JSON.parse(openOutgoing(seed, 0, BigInt(vector.outgoingIndex), memo) ?? "null"),
      ).toEqual({ channel: vector.channel, owner: vector.receiverOwner, note: noteOf(vector) });
    },
  );

  it.each(named(tagged))(
    "%s is a 101-byte tagged memo of the handshake channel that opens to the note",
    (_name, vector) => {
      const memo = hexToBytes(vector.memo);
      const opening = handshakes.find(
        (handshake) =>
          handshake.senderSeed === vector.senderSeed &&
          handshake.receiverSeed === vector.receiverSeed &&
          handshake.outgoingIndex === vector.outgoingIndex,
      );

      expect(opening?.channel).toBe(vector.channel);
      expect(memo).toHaveLength(101);
      expect(memo[0]).toBe(0x11);
      expect(JSON.parse(channelTags(vector.channel, vector.messageNumber, 1))).toEqual([
        vector.memoTag.slice(2),
      ]);
      expect(JSON.parse(openTagged(vector.channel, vector.messageNumber, memo) ?? "null")).toEqual(
        noteOf(vector),
      );
    },
  );
});
