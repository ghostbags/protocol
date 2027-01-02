import { entropyToMnemonic, mnemonicToEntropy } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english.js";
import { panic, Result, TaggedError } from "better-result";
import { checkBagSeed } from "../keys/app-key.ts";
import type { InvalidBagSeedError } from "../keys/app-key.ts";

export const MNEMONIC_WORD_COUNT = 24;

export type InvalidMnemonicReason = "word-count" | "unknown-word" | "checksum";

export class InvalidMnemonicError extends TaggedError("InvalidMnemonicError")<{
  reason: InvalidMnemonicReason;
  wordCount: number;
  position?: number;
  message: string;
  cause?: unknown;
}> {}

const ENGLISH_WORDS: ReadonlySet<string> = new Set(wordlist);

const toWords = (text: string): ReadonlyArray<string> =>
  text
    .normalize("NFKD")
    .toLowerCase()
    .split(/\s+/)
    .filter((word) => word.length > 0);

const checkWordCount = (
  words: ReadonlyArray<string>,
): Result<ReadonlyArray<string>, InvalidMnemonicError> =>
  words.length === MNEMONIC_WORD_COUNT
    ? Result.ok(words)
    : Result.err(
        new InvalidMnemonicError({
          reason: "word-count",
          wordCount: words.length,
          message: `A bag backup has ${MNEMONIC_WORD_COUNT} words, but this one has ${words.length}. Write all ${MNEMONIC_WORD_COUNT} words.`,
        }),
      );

const checkWordList = (
  words: ReadonlyArray<string>,
): Result<ReadonlyArray<string>, InvalidMnemonicError> => {
  const unknown = words.findIndex((word) => !ENGLISH_WORDS.has(word));
  return unknown === -1
    ? Result.ok(words)
    : Result.err(
        new InvalidMnemonicError({
          reason: "unknown-word",
          wordCount: words.length,
          position: unknown + 1,
          message: `Word ${unknown + 1} of the bag backup is not in the BIP-39 English word list. Check the spelling of that word.`,
        }),
      );
};

const checksumError = (words: ReadonlyArray<string>, cause: unknown): InvalidMnemonicError =>
  new InvalidMnemonicError({
    reason: "checksum",
    wordCount: words.length,
    message:
      "The checksum of the bag backup is wrong, so one or more words are wrong or in the wrong order. Check each word.",
    cause,
  });

const decodeWords = (words: ReadonlyArray<string>): Result<Uint8Array, InvalidMnemonicError> =>
  Result.try({
    try: () => mnemonicToEntropy(words.join(" "), wordlist),
    catch: (cause) => checksumError(words, cause),
  });

export const bagSeedToMnemonic = (seed: Uint8Array): Result<string, InvalidBagSeedError> =>
  checkBagSeed(seed).map((checked) =>
    Result.try(() => entropyToMnemonic(checked, wordlist)).match({
      ok: (words) => words,
      err: (error) => panic("BIP-39 encoding failed for a 32-byte bag seed.", error.cause),
    }),
  );

export const mnemonicToBagSeed = (text: string): Result<Uint8Array, InvalidMnemonicError> =>
  checkWordCount(toWords(text)).andThen(checkWordList).andThen(decodeWords);
