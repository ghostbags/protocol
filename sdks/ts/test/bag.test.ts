import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { Result } from "better-result";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import {
  bagSeedToMnemonic,
  createBagSeed,
  isGhostBagsError,
  loadCrypto,
  mnemonicToBagSeed,
  openBag,
} from "../src/index.ts";
import type { GhostBagsError } from "../src/index.ts";

const SEED = Uint8Array.from({ length: 32 }, (_, at) => 0x40 + at);
const WORDS =
  "legal winner thank year wave sausage worth useful legal winner thank year wave sausage worth useful legal winner thank year wave sausage worth title";

const wasm = (): Uint8Array => {
  const require = createRequire(import.meta.url);
  return readFileSync(require.resolve("@orbinum/crypto/orbinum_crypto_bg.wasm"));
};

const thrownBy = (run: () => void): GhostBagsError => {
  const result = Result.try(run);
  return result.isErr() && isGhostBagsError(result.error.cause)
    ? result.error.cause
    : expect.fail("No Ghost Bags error was thrown.");
};

describe("openBag before loadCrypto", () => {
  it("throws a CryptoNotLoadedError", () => {
    const error = thrownBy(() => openBag(SEED));

    expect(error).toMatchObject({ _tag: "CryptoNotLoadedError" });
    expect(isGhostBagsError(error)).toBe(true);
  });
});

describe("the bag helpers", () => {
  beforeAll(async () => {
    await loadCrypto({ wasm: wasm() });
  });

  it("make a 32-byte bag seed from the random source", () => {
    expect(createBagSeed({ randomBytes: (length) => new Uint8Array(length).fill(5) })).toEqual(
      new Uint8Array(32).fill(5),
    );
    expect(createBagSeed()).toHaveLength(32);
    expect(createBagSeed()).not.toEqual(createBagSeed());
  });

  it("give the BIP-39 words of a seed and the seed of the words", () => {
    const seed = new Uint8Array(32).fill(0x7f);

    expect(bagSeedToMnemonic(seed)).toBe(WORDS);
    expect(mnemonicToBagSeed(WORDS)).toEqual(seed);
  });

  it("restore the same bag from the 24 words", () => {
    const restored = openBag(mnemonicToBagSeed(bagSeedToMnemonic(SEED)));
    const original = openBag(SEED);

    expect(restored).toEqual(original);
    expect(restored.spendingKey).toBe(original.spendingKey);
    expect(restored.seed).toEqual(original.seed);
  });

  it("open a bag with the gb1 ghost address that others pay", () => {
    expect(openBag(new Uint8Array(32).fill(0x03)).ghostAddress).toBe(
      "gb1q9jwv3jrk50udesg2sdjs8tjrvga2nknljw7typtlsvhp8l6n78p52v5hkq",
    );
  });

  it("throw an InvalidMnemonicError that isGhostBagsError accepts", () => {
    const words = WORDS.split(" ").with(23, "zoo").join(" ");

    const error = thrownBy(() => mnemonicToBagSeed(words));

    expect(error).toMatchObject({ _tag: "InvalidMnemonicError", reason: "checksum" });
    expect(isGhostBagsError(error)).toBe(true);
  });

  it("throw an InvalidBagSeedError for a short seed", () => {
    expect(() => openBag(new Uint8Array(8))).toThrow(
      expect.objectContaining({ _tag: "InvalidBagSeedError", length: 8 }),
    );
    expect(() => bagSeedToMnemonic(new Uint8Array(8))).toThrow(
      expect.objectContaining({ _tag: "InvalidBagSeedError" }),
    );
  });

  it("load the crypto library only once", async () => {
    await loadCrypto({ wasm: new Uint8Array(0) });

    expect(openBag(SEED).account).toBe(0);
  });
});
