import { hkdfSync } from "node:crypto";
import {
  encodeVerifyInput,
  keygenFromSeed,
  signDeterministic,
  verify,
  verifyInput,
} from "xlayer-pqc/ml-dsa";
import { describe, expect, it } from "vite-plus/test";
import { deriveAppKey, signWithAppKey } from "../src/index.ts";

const BAG_SEED = new Uint8Array(32).fill(0x03);

const referenceSeed = (bagSeed: Uint8Array, index: number): Uint8Array =>
  new Uint8Array(hkdfSync("sha512", bagSeed, "GhostBags.v1", `ghostbags/app/mldsa/${index}`, 32));

const derive = (bagSeed: Uint8Array, index: number) => {
  const result = deriveAppKey(bagSeed, index);
  if (result.isErr()) {
    return expect.fail(result.error.message);
  }
  return result.value;
};

describe("deriveAppKey", () => {
  it("makes the ML-DSA-65 key of the HKDF-SHA-512 seed for the label ghostbags/app/mldsa/{n}", () => {
    const key = derive(BAG_SEED, 0);
    const reference = keygenFromSeed(referenceSeed(BAG_SEED, 0));

    expect(key.index).toBe(0);
    expect(key.publicKey).toEqual(reference.publicKey);
    expect(key.secretKey).toEqual(reference.secretKey);
  });

  it("gives the same key for the same bag seed and n", () => {
    expect(derive(new Uint8Array(32).fill(0x03), 7)).toEqual(derive(BAG_SEED, 7));
  });

  it("gives another key for another n or another bag seed", () => {
    const publicKeys = [
      derive(BAG_SEED, 0),
      derive(BAG_SEED, 1),
      derive(new Uint8Array(32).fill(0x04), 0),
    ].map((key) => Buffer.from(key.publicKey).toString("hex"));

    expect(new Set(publicKeys).size).toBe(3);
  });

  it.each([0, 31, 33, 64])("rejects a bag seed of %i bytes", (length) => {
    const result = deriveAppKey(new Uint8Array(length), 0);

    expect(result.isErr() && result.error).toMatchObject({
      _tag: "InvalidBagSeedError",
      length,
    });
  });

  it.each([-1, 1.5, 2 ** 32, Number.NaN])("rejects the key number %d", (index) => {
    const result = deriveAppKey(BAG_SEED, index);

    expect(result.isErr() && result.error).toMatchObject({ _tag: "InvalidAppKeyIndexError" });
  });

  it("accepts the largest key number", () => {
    expect(derive(BAG_SEED, 2 ** 32 - 1).index).toBe(2 ** 32 - 1);
  });
});

describe("signWithAppKey", () => {
  const message = new TextEncoder().encode("GhostBags.v1 app key message");

  it("signs like the X Layer PQ SDK and builds the precompile input pk, sig, msg", () => {
    const key = derive(BAG_SEED, 0);
    const result = signWithAppKey(key, message);
    if (result.isErr()) {
      return expect.fail(result.error.message);
    }
    const { signature, precompileInput } = result.value;

    expect(signature).toEqual(signDeterministic(key.secretKey, message));
    expect(verify(key.publicKey, message, signature)).toBe(true);
    expect(precompileInput).toEqual(encodeVerifyInput(key.publicKey, signature, message));
    expect(precompileInput).toHaveLength(1952 + 3309 + message.length);
    expect(verifyInput(precompileInput)).toBe(true);
  });

  it("rejects a key with a secret key of the wrong length", () => {
    const key = { ...derive(BAG_SEED, 0), secretKey: new Uint8Array(31) };

    const result = signWithAppKey(key, message);

    expect(result.isErr() && result.error).toMatchObject({ _tag: "InvalidAppKeyError" });
  });
});
