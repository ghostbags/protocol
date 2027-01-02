import { keygenFromSeed, toHex } from "xlayer-pqc/ml-dsa";
import { describe, expect, it } from "vite-plus/test";
import { committeePublicKeys } from "../src/index.ts";

const seedOf = (byte: number): Uint8Array => new Uint8Array(32).fill(byte);
const SEED_1 = seedOf(0x11);
const SEED_2 = seedOf(0x12);
const SEED_3 = seedOf(0x13);
const SEEDS = [SEED_1, SEED_2, SEED_3];

const keysOf = (seeds: ReadonlyArray<Uint8Array>) => {
  const result = committeePublicKeys(seeds);
  if (result.isErr()) {
    return expect.fail(result.error.message);
  }
  return result.value;
};

describe("committeePublicKeys", () => {
  it("gives nodes 1, 2 and 3 the ML-DSA-65 public keys of their seeds", () => {
    const keys = keysOf(SEEDS);

    expect(keys.map((key) => key.node)).toEqual([1, 2, 3]);
    expect(keys.map((key) => key.publicKey)).toEqual(
      SEEDS.map((seed) => toHex(keygenFromSeed(seed).publicKey)),
    );
  });

  it("names each key by the keccak256 hash of its public key", () => {
    const [first] = keysOf([seedOf(0x01), SEED_2, SEED_3]);

    expect(first?.keyHash).toBe(
      "0xf040b4e6b3f00456ed9a880cf139948a0978c970458d510cc2353f6293960c21",
    );
  });

  it.each([0, 2, 4])("rejects %i seeds", (count) => {
    const result = committeePublicKeys(SEEDS.concat(SEEDS).slice(0, count));

    expect(result.isErr() && result.error).toMatchObject({
      _tag: "InvalidCommitteeSizeError",
      count,
    });
  });

  it.each([0, 31, 33])("rejects a seed of %i bytes and names its node", (length) => {
    const result = committeePublicKeys([SEED_1, new Uint8Array(length), SEED_3]);

    expect(result.isErr() && result.error).toMatchObject({
      _tag: "InvalidCommitteeSeedError",
      node: 2,
      length,
    });
  });

  it("rejects 2 nodes with the same seed", () => {
    const result = committeePublicKeys([SEED_1, SEED_2, SEED_1]);

    expect(result.isErr() && result.error).toMatchObject({
      _tag: "DuplicateCommitteeKeyError",
      node: 3,
    });
  });
});
