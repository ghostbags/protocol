import { panic, Result, TaggedError } from "better-result";

export const FIELD_MODULUS = 0x7f_00_00_01;

export const DIGEST_BYTES = 48;

const DIGEST_WORDS = 12;

const DIGEST_PATTERN = /^[0-9a-f]{96}$/;

export class InvalidDigestError extends TaggedError("InvalidDigestError")<{
  field: string;
  message: string;
}> {}

const littleEndianWord = (hex: string, word: number): number =>
  Number.parseInt((hex.slice(word * 8, word * 8 + 8).match(/../g) ?? []).toReversed().join(""), 16);

export const isDigest = (value: unknown): value is string =>
  typeof value === "string" &&
  DIGEST_PATTERN.test(value) &&
  Array.from({ length: DIGEST_WORDS }, (_, word) => littleEndianWord(value, word)).every(
    (word) => word < FIELD_MODULUS,
  );

export const checkDigest = (field: string, value: string): Result<string, InvalidDigestError> =>
  isDigest(value)
    ? Result.ok(value)
    : Result.err(
        new InvalidDigestError({
          field,
          message: `The "${field}" field must be a digest: 96 lowercase hex digits, 12 little-endian 32-bit words that are each less than ${FIELD_MODULUS}.`,
        }),
      );

const RANDOM_BYTES_PER_WORD = 8;

const wordFromRandom = (bytes: Uint8Array, word: number): string => {
  const value = bytes
    .slice(word * RANDOM_BYTES_PER_WORD, (word + 1) * RANDOM_BYTES_PER_WORD)
    .reduce((total, byte) => total * 256n + BigInt(byte), 0n);
  const reduced = Number(value % BigInt(FIELD_MODULUS));
  return Array.from({ length: 4 }, (_, at) =>
    ((reduced >>> (at * 8)) & 0xff).toString(16).padStart(2, "0"),
  ).join("");
};

export const RANDOM_DIGEST_BYTES = DIGEST_WORDS * RANDOM_BYTES_PER_WORD;

export const digestFromRandom = (bytes: Uint8Array): string =>
  Array.from({ length: DIGEST_WORDS }, (_, word) => wordFromRandom(bytes, word)).join("");

export const randomDigest = (randomBytes: (length: number) => Uint8Array): string => {
  const bytes = randomBytes(RANDOM_DIGEST_BYTES);
  return bytes.length === RANDOM_DIGEST_BYTES
    ? digestFromRandom(bytes)
    : panic(
        `The random source gave ${bytes.length} bytes for a random digest, but a random digest needs ${RANDOM_DIGEST_BYTES} bytes.`,
      );
};
