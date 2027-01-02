import { channelTags, commitmentFromHidden, hiddenOwner, sealTagged } from "@orbinum/crypto";
import { panic, Result, TaggedError } from "better-result";
import { bytesToHex } from "viem";
import type { RandomBytes } from "../bag/bag-seed.ts";
import { CryptoNotLoadedError } from "../bag/open-bag.ts";
import type { Bag } from "../bag/open-bag.ts";
import type { Hex } from "../vectors/file.ts";

export const SHIELD_MEMO_FORMAT = 0x11;
export const SHIELD_MEMO_LENGTH = 101;
export const FIELD_PRIME = 2_130_706_433;
export const DIGEST_WORDS = 12;
export const MAX_MESSAGE_NUMBER = 2 ** 32 - 1;
export const MAX_NOTE_VALUE = 2n ** 128n - 1n;

const BLINDING_RANDOM_BYTES_PER_WORD = 8;
const TAG_WINDOW = 64;

export type ShieldNoteField = "messageNumber" | "value" | "asset" | "blinding";

export class InvalidShieldNoteError extends TaggedError("InvalidShieldNoteError")<{
  field: ShieldNoteField;
  message: string;
}> {}

export type ShieldNoteParameters = {
  readonly bag: Pick<Bag, "owner" | "selfChannel">;
  readonly asset: number;
  readonly value: bigint;
  readonly messageNumber: number;
  readonly blinding: string;
};

export type ShieldNote = {
  readonly hiddenOwner: Hex;
  readonly memo: Hex;
  readonly memoTag: Hex;
  readonly commitment: string;
  readonly note: {
    readonly value: bigint;
    readonly asset: number;
    readonly blinding: string;
  };
};

export type SealShieldNoteError = InvalidShieldNoteError | CryptoNotLoadedError;

const invalid = (field: ShieldNoteField, message: string): InvalidShieldNoteError =>
  new InvalidShieldNoteError({ field, message });

const isCanonicalDigest = (digest: string): boolean =>
  /^[0-9a-f]{96}$/.test(digest) &&
  Array.from({ length: DIGEST_WORDS }, (_, at) =>
    Number.parseInt(
      digest
        .slice(at * 8, at * 8 + 8)
        .match(/../g)
        ?.toReversed()
        .join("") ?? "",
      16,
    ),
  ).every((word) => word < FIELD_PRIME);

const checkParameters = (
  parameters: ShieldNoteParameters,
): Result<ShieldNoteParameters, InvalidShieldNoteError> => {
  const { messageNumber, value, asset, blinding } = parameters;
  if (!Number.isInteger(messageNumber) || messageNumber < 1 || messageNumber > MAX_MESSAGE_NUMBER) {
    return Result.err(
      invalid(
        "messageNumber",
        `A tagged memo has a message number from 1 to ${MAX_MESSAGE_NUMBER}, but it is ${messageNumber}.`,
      ),
    );
  }
  if (value < 1n || value > MAX_NOTE_VALUE) {
    return Result.err(
      invalid("value", `A shield note has a value from 1 to 2^128 - 1, but it is ${value}.`),
    );
  }
  if (!Number.isInteger(asset) || asset < 1 || asset >= FIELD_PRIME) {
    return Result.err(
      invalid(
        "asset",
        `An asset is a whole number from 1 to ${FIELD_PRIME - 1}, but it is ${asset}.`,
      ),
    );
  }
  return isCanonicalDigest(blinding)
    ? Result.ok(parameters)
    : Result.err(
        invalid(
          "blinding",
          "A blinding is 48 bytes in lowercase hex: 12 little-endian 32-bit words, each smaller than the KoalaBear prime.",
        ),
      );
};

const notLoaded = (cause: unknown): CryptoNotLoadedError =>
  new CryptoNotLoadedError({
    message:
      "The @orbinum/crypto WASM module is not loaded, so the shield note cannot be sealed. Load the module first.",
    cause,
  });

const seal = (parameters: ShieldNoteParameters): Result<ShieldNote, CryptoNotLoadedError> =>
  Result.try({
    try: (): ShieldNote => {
      const { bag, asset, value, messageNumber, blinding } = parameters;
      const hidden = hiddenOwner(bag.owner, blinding);
      const memo = sealTagged(
        bag.selfChannel,
        messageNumber,
        JSON.stringify({ value: value.toString(), asset, blinding }),
      );
      return {
        hiddenOwner: `0x${hidden}`,
        memo: bytesToHex(memo),
        memoTag: bytesToHex(memo.slice(1, 17)),
        commitment: commitmentFromHidden(value.toString(), asset, hidden),
        note: { value, asset, blinding },
      };
    },
    catch: notLoaded,
  });

export const sealShieldNote = (
  parameters: ShieldNoteParameters,
): Result<ShieldNote, SealShieldNoteError> => checkParameters(parameters).andThen(seal);

const wordHex = (random: Uint8Array, word: number): string => {
  const start = word * BLINDING_RANDOM_BYTES_PER_WORD;
  const wide = random
    .slice(start, start + BLINDING_RANDOM_BYTES_PER_WORD)
    .reduceRight((total, byte) => total * 256n + BigInt(byte), 0n);
  const reduced = Number(wide % BigInt(FIELD_PRIME));
  return Array.from({ length: 4 }, (_, at) =>
    ((reduced >>> (at * 8)) & 0xff).toString(16).padStart(2, "0"),
  ).join("");
};

export const randomBlinding = (randomBytes: RandomBytes): string => {
  const length = DIGEST_WORDS * BLINDING_RANDOM_BYTES_PER_WORD;
  const random = randomBytes(length);
  return random.length === length
    ? Array.from({ length: DIGEST_WORDS }, (_, word) => wordHex(random, word)).join("")
    : panic(
        `The random source gave ${random.length} bytes for a blinding, but a blinding needs ${length} bytes.`,
      );
};

type ParsedJson = { readonly value: unknown };

const toTags = (tags: unknown): ReadonlyArray<Hex> =>
  Array.isArray(tags) && tags.every((tag) => typeof tag === "string")
    ? tags.map((tag): Hex => `0x${String(tag)}`)
    : panic("@orbinum/crypto channelTags did not give a JSON array of tags.");

const tagWindow = (
  channel: string,
  from: number,
): Result<ReadonlyArray<Hex>, CryptoNotLoadedError> =>
  Result.try({
    try: (): ParsedJson => ({ value: JSON.parse(channelTags(channel, from, TAG_WINDOW)) }),
    catch: notLoaded,
  }).map(({ value }) => toTags(value));

export const nextMessageNumber = (
  channel: string,
  usedTags: ReadonlyArray<Hex>,
): Result<number, CryptoNotLoadedError> => {
  const used = new Set(usedTags);
  for (let from = 1; from <= MAX_MESSAGE_NUMBER; from += TAG_WINDOW) {
    const window = tagWindow(channel, from);
    if (window.isErr()) {
      return Result.err(window.error);
    }
    const free = window.value.findIndex((tag) => !used.has(tag));
    if (free >= 0) {
      return Result.ok(from + free);
    }
  }
  return panic("Every message number of the channel is used.");
};
