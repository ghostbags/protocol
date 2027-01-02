import { keygenFromSeed, toHex } from "xlayer-pqc/ml-dsa";
import { describe, expect, it } from "vite-plus/test";
import { screenerPublicKey } from "../src/index.ts";

const SEED = new Uint8Array(32).fill(0x21);

describe("screenerPublicKey", () => {
  it("gives the ML-DSA-65 public key of the seed", () => {
    const key = screenerPublicKey(SEED).unwrap();

    expect(key.publicKey).toBe(toHex(keygenFromSeed(SEED).publicKey));
  });

  it("names the key by the keccak256 hash of its public key", () => {
    const key = screenerPublicKey(new Uint8Array(32).fill(0x01)).unwrap();

    expect(key.keyHash).toBe("0xf040b4e6b3f00456ed9a880cf139948a0978c970458d510cc2353f6293960c21");
  });

  it.each([0, 31, 33])("rejects a seed of %i bytes", (length) => {
    const result = screenerPublicKey(new Uint8Array(length));

    expect(result.isErr() && result.error).toMatchObject({
      _tag: "InvalidScreenerSeedError",
      length,
    });
  });
});
