import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { initSync, nullifier } from "@orbinum/crypto";
import { base64urlnopad } from "@scure/base";
import { bytesToHex } from "viem";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import { decodeViewKey, encodeViewKey, openBag, VIEW_KEY_PREFIX } from "../src/index.ts";
import type { Bag, InvalidViewKeyError, ViewKey } from "../src/index.ts";

beforeAll(() => {
  const require = createRequire(import.meta.url);
  initSync({ module: readFileSync(require.resolve("@orbinum/crypto/orbinum_crypto_bg.wasm")) });
});

const bagOf = (fill: number): Bag =>
  openBag(new Uint8Array(32).fill(fill)).match({
    ok: (bag) => bag,
    err: (error) => expect.fail(error.message),
  });

const COMMITMENT = "05000000".repeat(12);

const viewKeyOf = (bag: Bag): ViewKey => ({
  chainId: 1952,
  pool: "0xE87221708b5e35155f189E7939305B63CeC8C9c3",
  owner: bag.owner,
  selfChannel: bag.selfChannel,
  channels: {
    self: { nextMessage: 4 },
    inbound: [{ channel: `0x${"11".repeat(32)}`, nextMessage: 2, openedAt: 1 }],
    outbound: [
      {
        status: "open",
        receiver: bagOf(0x7f).owner,
        channel: `0x${"22".repeat(32)}`,
        outgoingIndex: 0,
        nextMessage: 3,
        openedAt: 5,
      },
      {
        status: "pending",
        receiver: bagOf(0x42).owner,
        channel: `0x${"33".repeat(32)}`,
        outgoingIndex: 1,
      },
    ],
  },
  notes: [
    {
      commitment: `0x${COMMITMENT}`,
      nullifier: `0x${nullifier(COMMITMENT, bag.spendingKey)}`,
    },
  ],
});

const encoded = (viewKey: ViewKey): string =>
  encodeViewKey(viewKey).match({ ok: (text) => text, err: (error) => expect.fail(error.message) });

const bytesOf = (text: string): Uint8Array =>
  base64urlnopad.decode(text.slice(VIEW_KEY_PREFIX.length));

const textOf = (bytes: Uint8Array): string => `${VIEW_KEY_PREFIX}${base64urlnopad.encode(bytes)}`;

const refusal = (text: string): InvalidViewKeyError =>
  decodeViewKey(text).match({
    ok: () => expect.fail("the View key should be refused"),
    err: (error) => error,
  });

describe("View key", () => {
  it("decodes to the View key that was encoded", () => {
    const viewKey = viewKeyOf(bagOf(0x03));

    expect(decodeViewKey(encoded(viewKey)).unwrap()).toStrictEqual({
      ...viewKey,
      pool: viewKey.pool.toLowerCase(),
    });
  });

  it("is one string with the gbview1. prefix and URL-safe base64 after it", () => {
    expect(encoded(viewKeyOf(bagOf(0x03)))).toMatch(/^gbview1\.[A-Za-z0-9_-]+$/);
  });

  it("gives the pool address in lowercase", () => {
    expect(decodeViewKey(encoded(viewKeyOf(bagOf(0x03)))).unwrap().pool).toBe(
      "0xe87221708b5e35155f189e7939305b63cec8c9c3",
    );
  });

  it("holds the owner, but not the seed or the spending key of the Bag", () => {
    const bag = bagOf(0x03);
    const hex = bytesToHex(bytesOf(encoded(viewKeyOf(bag))));

    expect(hex).toContain(bag.owner);
    expect(hex).not.toContain(bag.spendingKey);
    expect(hex).not.toContain(bytesToHex(bag.seed).slice(2));
    expect(Object.keys(decodeViewKey(encoded(viewKeyOf(bag))).unwrap()).toSorted()).toStrictEqual(
      ["channels", "chainId", "notes", "owner", "pool", "selfChannel"].toSorted(),
    );
  });

  it("refuses a string without the gbview prefix", () => {
    expect(refusal("gbvie1.AAAA")).toMatchObject({ _tag: "InvalidViewKeyError", reason: "format" });
  });

  it("refuses a later version", () => {
    const body = encoded(viewKeyOf(bagOf(0x03))).slice(VIEW_KEY_PREFIX.length);

    expect(refusal(`gbview2.${body}`)).toMatchObject({ reason: "version" });
  });

  it("refuses characters that are not URL-safe base64", () => {
    expect(refusal(`${VIEW_KEY_PREFIX}AA+A`)).toMatchObject({ reason: "format" });
  });

  it("refuses a View key that is too short or has bytes after its end", () => {
    const bytes = bytesOf(encoded(viewKeyOf(bagOf(0x03))));

    expect(refusal(textOf(bytes.slice(0, -1)))).toMatchObject({ reason: "length" });
    expect(refusal(textOf(Uint8Array.of(...bytes, 0)))).toMatchObject({ reason: "length" });
  });

  it("refuses an owner that is not a canonical digest", () => {
    const bytes = bytesOf(encoded(viewKeyOf(bagOf(0x03))));
    const changed = Uint8Array.from(bytes).fill(0xff, 28, 32);

    expect(refusal(textOf(changed))).toMatchObject({ reason: "field" });
  });

  it("refuses an outbound channel with an unknown status", () => {
    const viewKey = viewKeyOf(bagOf(0x03));
    const bytes = bytesOf(encoded({ ...viewKey, channels: { ...viewKey.channels, inbound: [] } }));
    const statusAt = 8 + 20 + 48 + 32 + 4 + 4 + 4;
    const changed = Uint8Array.from(bytes).fill(2, statusAt, statusAt + 1);

    expect(refusal(textOf(changed))).toMatchObject({ reason: "field" });
  });

  it("refuses a message counter of 0", () => {
    const viewKey = viewKeyOf(bagOf(0x03));
    const bytes = bytesOf(encoded(viewKey));
    const selfCounterAt = 8 + 20 + 48 + 32;
    const changed = Uint8Array.from(bytes).fill(0, selfCounterAt, selfCounterAt + 4);

    expect(refusal(textOf(changed))).toMatchObject({ reason: "field" });
    expect(
      encodeViewKey({ ...viewKey, channels: { ...viewKey.channels, self: { nextMessage: 0 } } }),
    ).toMatchObject({ error: { reason: "field" } });
  });

  it("refuses to encode a View key with an owner that is not a digest", () => {
    expect(encodeViewKey({ ...viewKeyOf(bagOf(0x03)), owner: "00" })).toMatchObject({
      error: { _tag: "InvalidViewKeyError", reason: "field" },
    });
  });
});
