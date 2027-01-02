import { hkdfSync } from "node:crypto";
import { keygenFromSeed, verify } from "xlayer-pqc/ml-dsa";
import { keccak256, toHex } from "viem";
import { describe, expect, it } from "vite-plus/test";
import { deriveAccountKey, deriveAppKey, signWithAccountKey } from "../src/index.ts";

const BAG_SEED = new Uint8Array(32).fill(0x03);

const referenceSeed = (bagSeed: Uint8Array, index: number): Uint8Array =>
  new Uint8Array(
    hkdfSync("sha512", bagSeed, "GhostBags.v1", `ghostbags/account/mldsa/${index}`, 32),
  );

const derive = (bagSeed: Uint8Array, index: number) => {
  const result = deriveAccountKey(bagSeed, index);
  if (result.isErr()) {
    return expect.fail(result.error.message);
  }
  return result.value;
};

describe("deriveAccountKey", () => {
  it("makes the ML-DSA-65 key of the HKDF-SHA-512 seed for the label ghostbags/account/mldsa/{n}", () => {
    const key = derive(BAG_SEED, 0);
    const reference = keygenFromSeed(referenceSeed(BAG_SEED, 0));

    expect(key.index).toBe(0);
    expect(key.seed).toEqual(referenceSeed(BAG_SEED, 0));
    expect(key.publicKey).toEqual(reference.publicKey);
    expect(key.secretKey).toEqual(reference.secretKey);
  });

  it("gives the keccak256 hash of the public key, which names the GhostAccount", () => {
    const key = derive(BAG_SEED, 2);

    expect(key.publicKeyHash).toBe(keccak256(key.publicKey));
  });

  it("gives the same key for the same bag seed and n, and another key for another n", () => {
    expect(derive(new Uint8Array(32).fill(0x03), 5)).toEqual(derive(BAG_SEED, 5));
    expect(derive(BAG_SEED, 1).publicKeyHash).not.toBe(derive(BAG_SEED, 0).publicKeyHash);
  });

  it("gives a key that is not the App key with the same n", () => {
    const app = deriveAppKey(BAG_SEED, 0);

    expect(app.isOk() && toHex(app.value.publicKey)).not.toBe(toHex(derive(BAG_SEED, 0).publicKey));
  });

  it.each([0, 31, 33])("rejects a bag seed of %i bytes", (length) => {
    const result = deriveAccountKey(new Uint8Array(length), 0);

    expect(result.isErr() && result.error).toMatchObject({
      _tag: "InvalidBagSeedError",
      length,
    });
  });

  it.each([-1, 1.5, 2 ** 32, Number.NaN])("rejects the key number %d", (index) => {
    const result = deriveAccountKey(BAG_SEED, index);

    expect(result.isErr() && result.error).toMatchObject({
      _tag: "InvalidAccountKeyIndexError",
    });
  });
});

describe("signWithAccountKey", () => {
  it("signs a message that the public key verifies", () => {
    const key = derive(BAG_SEED, 0);
    const message = new Uint8Array(32).fill(0x42);

    const signed = signWithAccountKey(key, message);

    expect(signed.isOk() && verify(key.publicKey, message, signed.value.signature)).toBe(true);
  });

  it("rejects a key with a broken secret key", () => {
    const key = { ...derive(BAG_SEED, 0), secretKey: new Uint8Array(3) };

    const signed = signWithAccountKey(key, new Uint8Array(32));

    expect(signed.isErr() && signed.error._tag).toBe("InvalidAccountKeyError");
  });
});
