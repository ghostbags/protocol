import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import {
  channelTags,
  hiddenOwner,
  initSync,
  memoFormat,
  noteCommitment,
  openTagged,
} from "@orbinum/crypto";
import { hexToBytes } from "viem";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import {
  nextMessageNumber,
  openBag,
  randomBlinding,
  randomDigest,
  sealShieldNote,
  SHIELD_MEMO_FORMAT,
  SHIELD_MEMO_LENGTH,
} from "../src/index.ts";
import type { Hex } from "../src/index.ts";

const FIELD_PRIME = 2 ** 31 - 2 ** 24 + 1;
const BLINDING = "07000000".repeat(12);

const counterBytes = (length: number): Uint8Array => Uint8Array.from({ length }, (_, at) => at);

beforeAll(() => {
  const require = createRequire(import.meta.url);
  initSync({ module: readFileSync(require.resolve("@orbinum/crypto/orbinum_crypto_bg.wasm")) });
});

const bag = () => openBag(new Uint8Array(32).fill(0x03)).unwrap();

const tagOf = (channel: string, n: number): Hex => {
  const tags: unknown = JSON.parse(channelTags(channel, n, 1));
  return Array.isArray(tags) && typeof tags[0] === "string"
    ? `0x${tags[0]}`
    : expect.fail("channelTags gave no tag");
};

const words = (digest: string): ReadonlyArray<number> =>
  Array.from({ length: 12 }, (_, at) =>
    Buffer.from(digest.slice(at * 8, at * 8 + 8), "hex").readUInt32LE(0),
  );

describe("sealShieldNote", () => {
  it("makes a 101-byte tagged memo in the self channel that opens to the net amount", () => {
    const opened = bag();

    const shielded = sealShieldNote({
      bag: opened,
      asset: 1,
      value: 99_800n,
      messageNumber: 3,
      blinding: BLINDING,
    }).unwrap();

    const memo = hexToBytes(shielded.memo);
    expect(memo).toHaveLength(SHIELD_MEMO_LENGTH);
    expect(memo[0]).toBe(SHIELD_MEMO_FORMAT);
    expect(SHIELD_MEMO_FORMAT).toBe(0x11);
    expect(memoFormat(memo)).toBe("tagged");
    expect(shielded.memoTag).toBe(tagOf(opened.selfChannel, 3));
    expect(JSON.parse(openTagged(opened.selfChannel, 3, memo) ?? "null")).toEqual({
      value: "99800",
      asset: 1,
      blinding: BLINDING,
    });
  });

  it("gives the hidden owner of the bag owner and the commitment of the note", () => {
    const opened = bag();

    const shielded = sealShieldNote({
      bag: opened,
      asset: 2,
      value: 100_000_000n,
      messageNumber: 1,
      blinding: BLINDING,
    }).unwrap();

    expect(shielded.hiddenOwner).toBe(`0x${hiddenOwner(opened.owner, BLINDING)}`);
    expect(hexToBytes(shielded.hiddenOwner)).toHaveLength(48);
    expect(shielded.commitment).toBe(noteCommitment("100000000", 2, opened.owner, BLINDING));
    expect(shielded.note).toEqual({ value: 100_000_000n, asset: 2, blinding: BLINDING });
  });

  it.each([
    ["messageNumber", { messageNumber: 0 }],
    ["messageNumber", { messageNumber: 1.5 }],
    ["messageNumber", { messageNumber: 2 ** 32 }],
    ["value", { value: 0n }],
    ["value", { value: -1n }],
    ["value", { value: 2n ** 128n }],
    ["asset", { asset: 0 }],
    ["asset", { asset: FIELD_PRIME }],
    ["blinding", { blinding: "ff".repeat(48) }],
    ["blinding", { blinding: "07" }],
  ] as const)("refuses a bad %s", (field, change) => {
    const result = sealShieldNote({
      bag: bag(),
      asset: 1,
      value: 1n,
      messageNumber: 1,
      blinding: BLINDING,
      ...change,
    });

    expect(result.isErr() && result.error).toMatchObject({
      _tag: "InvalidShieldNoteError",
      field,
    });
  });
});

describe("randomBlinding", () => {
  it.each([0x00, 0x5a, 0xff])("gives a canonical digest from random bytes 0x%s", (fill) => {
    const blinding = randomBlinding((length) => new Uint8Array(length).fill(fill));

    expect(blinding).toMatch(/^[0-9a-f]{96}$/);
    expect(words(blinding).every((word) => word < FIELD_PRIME)).toBe(true);
    expect(() => hiddenOwner(bag().owner, blinding)).not.toThrow();
  });

  it("gives other blindings for other random bytes", () => {
    const a = randomBlinding((length) => new Uint8Array(length).fill(1));
    const b = randomBlinding((length) => new Uint8Array(length).fill(2));

    expect(a).not.toBe(b);
  });

  it("is the random digest of the same random bytes", () => {
    expect(randomBlinding(counterBytes)).toBe(randomDigest(counterBytes));
  });
});

describe("nextMessageNumber", () => {
  it("is 1 when the self channel has no memo yet", () => {
    expect(nextMessageNumber(bag().selfChannel, []).unwrap()).toBe(1);
  });

  it("is the first message number whose tag no memo uses", () => {
    const channel = bag().selfChannel;
    const other = openBag(new Uint8Array(32).fill(0x04)).unwrap().selfChannel;
    const used = [tagOf(channel, 1), tagOf(channel, 2), tagOf(other, 3)];

    expect(nextMessageNumber(channel, used).unwrap()).toBe(3);
  });

  it("looks past a long run of used tags", () => {
    const channel = bag().selfChannel;
    const used = Array.from({ length: 70 }, (_, at) => tagOf(channel, at + 1));

    expect(nextMessageNumber(channel, used).unwrap()).toBe(71);
  });

  it("starts at the first number it is given and skips the used tags from there", () => {
    const channel = bag().selfChannel;
    const used = [tagOf(channel, 5), tagOf(channel, 6)];

    expect(nextMessageNumber(channel, used, 5).unwrap()).toBe(7);
    expect(nextMessageNumber(channel, used, 4).unwrap()).toBe(4);
  });
});
