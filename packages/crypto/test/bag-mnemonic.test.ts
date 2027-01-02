import { describe, expect, it } from "vite-plus/test";
import { bagSeedToMnemonic, mnemonicToBagSeed } from "../src/index.ts";

const fromHex = (hex: string): Uint8Array =>
  Uint8Array.from(hex.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16));

const BIP39_VECTORS = [
  [
    "0000000000000000000000000000000000000000000000000000000000000000",
    "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon art",
  ],
  [
    "7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f",
    "legal winner thank year wave sausage worth useful legal winner thank year wave sausage worth useful legal winner thank year wave sausage worth title",
  ],
  [
    "8080808080808080808080808080808080808080808080808080808080808080",
    "letter advice cage absurd amount doctor acoustic avoid letter advice cage absurd amount doctor acoustic avoid letter advice cage absurd amount doctor acoustic bless",
  ],
  [
    "ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff",
    "zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo vote",
  ],
] as const;

const SEED = fromHex("7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f");
const WORDS = BIP39_VECTORS[1][1];

const errorOf = (text: string) => {
  const result = mnemonicToBagSeed(text);
  return result.isErr() ? result.error : expect.fail("The mnemonic was accepted.");
};

describe("bagSeedToMnemonic", () => {
  it.each(BIP39_VECTORS)("gives the BIP-39 English words of bag seed %s", (seed, words) => {
    expect(bagSeedToMnemonic(fromHex(seed)).unwrap()).toBe(words);
  });

  it("gives 24 words", () => {
    expect(bagSeedToMnemonic(SEED).unwrap().split(" ")).toHaveLength(24);
  });

  it("refuses a bag seed that does not have 32 bytes", () => {
    const result = bagSeedToMnemonic(new Uint8Array(16));

    expect(result.isErr() && result.error).toMatchObject({
      _tag: "InvalidBagSeedError",
      length: 16,
    });
  });
});

describe("mnemonicToBagSeed", () => {
  it.each(BIP39_VECTORS)("restores bag seed %s from its 24 words", (seed, words) => {
    expect(mnemonicToBagSeed(words).unwrap()).toEqual(fromHex(seed));
  });

  it("accepts capital letters and extra spaces, tabs and line breaks", () => {
    const messy = `  ${WORDS.toUpperCase().replaceAll(" ", " \n\t ")}  `;

    expect(mnemonicToBagSeed(messy).unwrap()).toEqual(SEED);
  });

  it("refuses a backup that does not have 24 words", () => {
    expect(
      errorOf(
        "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about",
      ),
    ).toMatchObject({
      _tag: "InvalidMnemonicError",
      reason: "word-count",
      wordCount: 12,
    });
  });

  it("gives the position of a word that is not in the English word list", () => {
    const words = WORDS.split(" ").with(5, "ghostbags").join(" ");

    expect(errorOf(words)).toMatchObject({
      _tag: "InvalidMnemonicError",
      reason: "unknown-word",
      wordCount: 24,
      position: 6,
    });
  });

  it("refuses 24 English words with a bad checksum", () => {
    const words = WORDS.split(" ").with(23, "zoo").join(" ");

    expect(errorOf(words)).toMatchObject({
      _tag: "InvalidMnemonicError",
      reason: "checksum",
      wordCount: 24,
    });
  });

  it("does not put the words in the error", () => {
    const words = WORDS.split(" ").with(23, "zoo").join(" ");
    const error = errorOf(words);

    expect(`${error.message} ${JSON.stringify(error)} ${String(error.cause)}`).not.toMatch(
      /legal|winner|sausage/,
    );
  });
});
