import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { initSync, noteCommitment } from "@orbinum/crypto";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import {
  ghostAddressOf,
  handshakeOutgoingTag,
  openBag,
  openChannelNote,
  openHandshakeMemo,
  openSentHandshake,
  outgoingMemoTag,
  sealHandshakeMemo,
  sealTaggedMemo,
} from "../src/index.ts";
import type { Bag, MemoNote } from "../src/index.ts";

const bagOf = (fill: number): Bag =>
  openBag(new Uint8Array(32).fill(fill)).match({
    ok: (bag) => bag,
    err: (error) => expect.fail(error.message),
  });

const NOTE: MemoNote = { value: 25_000n, asset: 1, blinding: "05000000".repeat(12) };

const bytes = (hex: string): Uint8Array => Uint8Array.from(Buffer.from(hex.slice(2), "hex"));

const commitmentFor = (receiver: Bag, note: MemoNote): string =>
  noteCommitment(note.value.toString(), note.asset, receiver.owner, note.blinding);

const handshake = (sender: Bag, receiver: Bag, outgoingIndex = 0, note = NOTE) =>
  sealHandshakeMemo({
    bag: sender,
    outgoingIndex,
    receiver: { ghostAddress: receiver.ghostAddress, keyBundle: receiver.keyBundle },
    note,
  }).match({ ok: (sealed) => sealed, err: (error) => expect.fail(error.message) });

beforeAll(() => {
  const require = createRequire(import.meta.url);
  initSync({ module: readFileSync(require.resolve("@orbinum/crypto/orbinum_crypto_bg.wasm")) });
});

describe("sealHandshakeMemo", () => {
  it("seals a 1317-byte handshake memo that the receiver opens to the channel and the note", () => {
    const [sender, receiver] = [bagOf(0x11), bagOf(0x22)];
    const sealed = handshake(sender, receiver);

    expect(bytes(sealed.memo)).toHaveLength(1317);
    expect(bytes(sealed.memo)[0]).toBe(0x12);
    expect(
      openHandshakeMemo({
        bag: receiver,
        memo: bytes(sealed.memo),
        commitment: commitmentFor(receiver, NOTE),
      }).unwrap(),
    ).toStrictEqual({ status: "opened", channel: sealed.channel, note: NOTE });
  });

  it("gives the same memo for the same outgoing index and another channel for the next index", () => {
    const [sender, receiver] = [bagOf(0x11), bagOf(0x22)];

    expect(handshake(sender, receiver, 3)).toStrictEqual(handshake(sender, receiver, 3));
    expect(handshake(sender, receiver, 4).channel).not.toBe(handshake(sender, receiver, 3).channel);
  });

  it("refuses a key bundle that is not the bundle of the ghost address", () => {
    const [sender, receiver, other] = [bagOf(0x11), bagOf(0x22), bagOf(0x33)];
    const sealed = sealHandshakeMemo({
      bag: sender,
      outgoingIndex: 0,
      receiver: { ghostAddress: receiver.ghostAddress, keyBundle: other.keyBundle },
      note: NOTE,
    });

    expect(sealed.isErr() && sealed.error._tag).toBe("KeyBundleMismatchError");
  });

  it("refuses a bundle whose X-Wing key is not a valid key", () => {
    const sender = bagOf(0x11);
    const valid = bagOf(0x22).keyBundle;
    const keyBundle: `0x${string}` = `0x${valid.slice(2, 202)}${"ff".repeat(100)}${valid.slice(402)}`;
    const ghostAddress = ghostAddressOf(keyBundle).unwrap();
    const sealed = sealHandshakeMemo({
      bag: sender,
      outgoingIndex: 0,
      receiver: { ghostAddress, keyBundle },
      note: NOTE,
    });

    expect(sealed.isErr() && sealed.error._tag).toBe("InvalidKeyBundleError");
    expect(sealed.isErr() && "reason" in sealed.error && sealed.error.reason).toBe("xWingKey");
  });

  it("refuses a note with an asset of 0, a blinding that is not a digest or a negative outgoing index", () => {
    const [sender, receiver] = [bagOf(0x11), bagOf(0x22)];
    const seal = (changes: Readonly<{ note?: MemoNote; outgoingIndex?: number }>) =>
      sealHandshakeMemo({
        bag: sender,
        outgoingIndex: changes.outgoingIndex ?? 0,
        receiver: { ghostAddress: receiver.ghostAddress, keyBundle: receiver.keyBundle },
        note: changes.note ?? NOTE,
      });

    expect(seal({ note: { ...NOTE, asset: 0 } }).isErr()).toBe(true);
    expect(seal({ note: { ...NOTE, blinding: "ff".repeat(48) } }).isErr()).toBe(true);
    expect(seal({ note: { ...NOTE, value: -1n } }).isErr()).toBe(true);
    const index = seal({ outgoingIndex: -1 });
    expect(index.isErr() && index.error._tag).toBe("InvalidMemoNoteError");
    expect(index.isErr() && "field" in index.error && index.error.field).toBe("outgoingIndex");
  });
});

describe("openHandshakeMemo", () => {
  it("does not open a handshake to another Bag", () => {
    const [sender, receiver] = [bagOf(0x11), bagOf(0x22)];
    const sealed = handshake(sender, receiver);

    expect(
      openHandshakeMemo({
        bag: sender,
        memo: bytes(sealed.memo),
        commitment: commitmentFor(receiver, NOTE),
      }).unwrap(),
    ).toStrictEqual({ status: "not-opened" });
  });

  it("finds a note whose commitment is not the leaf commitment", () => {
    const [sender, receiver] = [bagOf(0x11), bagOf(0x22)];
    const sealed = handshake(sender, receiver);

    expect(
      openHandshakeMemo({
        bag: receiver,
        memo: bytes(sealed.memo),
        commitment: commitmentFor(receiver, { ...NOTE, value: NOTE.value + 1n }),
      }).unwrap(),
    ).toStrictEqual({ status: "wrong-commitment", channel: sealed.channel, note: NOTE });
  });

  it("does not open a tagged memo", () => {
    const receiver = bagOf(0x22);
    const memo = sealTaggedMemo({ channel: receiver.selfChannel, messageNumber: 1, note: NOTE });

    expect(
      openHandshakeMemo({
        bag: receiver,
        memo: bytes(memo.unwrap()),
        commitment: commitmentFor(receiver, NOTE),
      }).unwrap(),
    ).toStrictEqual({ status: "not-opened" });
  });
});

describe("sealTaggedMemo", () => {
  it("seals message 1 of the handshake channel, which the receiver opens with the channel", () => {
    const [sender, receiver] = [bagOf(0x11), bagOf(0x22)];
    const sealed = handshake(sender, receiver);
    const memo = sealTaggedMemo({ channel: sealed.channel, messageNumber: 1, note: NOTE }).unwrap();

    expect(bytes(memo)).toHaveLength(101);
    expect(
      openChannelNote({
        owner: receiver.owner,
        channel: sealed.channel,
        messageNumber: 1,
        memo: bytes(memo),
        commitment: commitmentFor(receiver, NOTE),
      }).unwrap(),
    ).toStrictEqual({ status: "opened", note: NOTE });
  });

  it("refuses message 0, which belongs to the handshake", () => {
    const memo = sealTaggedMemo({ channel: bagOf(0x22).selfChannel, messageNumber: 0, note: NOTE });

    expect(memo.isErr() && "field" in memo.error && memo.error.field).toBe("messageNumber");
  });

  it("seals a note of value 0, as the change of a send that spends the whole note", () => {
    const owner = bagOf(0x22);
    const change = { ...NOTE, value: 0n };
    const memo = sealTaggedMemo({ channel: owner.selfChannel, messageNumber: 2, note: change });

    expect(
      openChannelNote({
        owner: owner.owner,
        channel: owner.selfChannel,
        messageNumber: 2,
        memo: bytes(memo.unwrap()),
        commitment: commitmentFor(owner, change),
      }).unwrap(),
    ).toStrictEqual({ status: "opened", note: change });
  });
});

describe("the sender finds its own handshakes", () => {
  it("reads the outgoing tag of the memo and opens it to the channel, the receiver owner and the note", () => {
    const [sender, receiver] = [bagOf(0x11), bagOf(0x22)];
    const sealed = handshake(sender, receiver, 7);
    const memo = bytes(sealed.memo);

    expect(handshakeOutgoingTag(memo)).toBe(outgoingMemoTag(sender, 7).unwrap());
    expect(outgoingMemoTag(sender, 8).unwrap()).not.toBe(handshakeOutgoingTag(memo));
    expect(openSentHandshake({ bag: sender, outgoingIndex: 7, memo }).unwrap()).toStrictEqual({
      channel: sealed.channel,
      receiver: receiver.owner,
      note: NOTE,
    });
    expect(openSentHandshake({ bag: sender, outgoingIndex: 6, memo }).unwrap()).toBeUndefined();
    expect(openSentHandshake({ bag: receiver, outgoingIndex: 7, memo }).unwrap()).toBeUndefined();
  });

  it("has no outgoing tag in a tagged memo", () => {
    const memo = sealTaggedMemo({ channel: bagOf(0x22).selfChannel, messageNumber: 1, note: NOTE });

    expect(handshakeOutgoingTag(bytes(memo.unwrap()))).toBeUndefined();
  });
});
