import { hkdf } from "@noble/hashes/hkdf.js";
import { sha512 } from "@noble/hashes/sha2.js";
import { panic, Result, TaggedError } from "better-result";
import { ML_DSA_65_SIGNER } from "./ml-dsa-65.ts";
import type { KeyPair } from "./ml-dsa-65.ts";

export const APP_KEY_HKDF_SALT = "GhostBags.v1";
export const BAG_SEED_LENGTH = 32;
export const MAX_APP_KEY_INDEX = 2 ** 32 - 1;

export const appKeyLabel = (index: number): string => `ghostbags/app/mldsa/${index}`;

export type AppKey = {
  readonly index: number;
  readonly seed: Uint8Array;
  readonly publicKey: Uint8Array;
  readonly secretKey: Uint8Array;
};

export class InvalidBagSeedError extends TaggedError("InvalidBagSeedError")<{
  length: number;
  message: string;
}> {}

export class InvalidAppKeyIndexError extends TaggedError("InvalidAppKeyIndexError")<{
  index: number;
  message: string;
}> {}

export class InvalidAppKeyError extends TaggedError("InvalidAppKeyError")<{
  message: string;
  cause: unknown;
}> {}

export type DeriveAppKeyError = InvalidBagSeedError | InvalidAppKeyIndexError;

const ML_DSA_65_SEED_LENGTH = 32;

const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);

export const checkBagSeed = (bagSeed: Uint8Array): Result<Uint8Array, InvalidBagSeedError> =>
  bagSeed.length === BAG_SEED_LENGTH
    ? Result.ok(bagSeed)
    : Result.err(
        new InvalidBagSeedError({
          length: bagSeed.length,
          message: `A bag seed has ${BAG_SEED_LENGTH} bytes, but this one has ${bagSeed.length}.`,
        }),
      );

export const isKeyIndex = (index: number): boolean =>
  Number.isInteger(index) && index >= 0 && index <= MAX_APP_KEY_INDEX;

const checkIndex = (index: number): Result<number, InvalidAppKeyIndexError> =>
  isKeyIndex(index)
    ? Result.ok(index)
    : Result.err(
        new InvalidAppKeyIndexError({
          index,
          message: `An App key number is a whole number from 0 to ${MAX_APP_KEY_INDEX}, but it is ${index}.`,
        }),
      );

export const bagKeySeed = (bagSeed: Uint8Array, label: string): Uint8Array =>
  hkdf(sha512, bagSeed, utf8(APP_KEY_HKDF_SALT), utf8(label), ML_DSA_65_SEED_LENGTH);

export const keyPairFromSeed = (seed: Uint8Array): KeyPair =>
  Result.try(() => ML_DSA_65_SIGNER.keygen(seed)).match({
    ok: (keyPair) => keyPair,
    err: (error) => panic("ML-DSA-65 key generation failed for a 32-byte seed.", error.cause),
  });

const appKeySeed = (bagSeed: Uint8Array, index: number): Uint8Array =>
  bagKeySeed(bagSeed, appKeyLabel(index));

const appKeyFromSeed = (index: number, seed: Uint8Array): AppKey => ({
  index,
  seed,
  ...keyPairFromSeed(seed),
});

export const deriveAppKey = (
  bagSeed: Uint8Array,
  index: number,
): Result<AppKey, DeriveAppKeyError> =>
  checkBagSeed(bagSeed).andThen((seed) =>
    checkIndex(index).map((checked) => appKeyFromSeed(checked, appKeySeed(seed, checked))),
  );

export type AppKeySignature = {
  readonly signature: Uint8Array;
  readonly precompileInput: Uint8Array;
};

export const signWithAppKey = (
  appKey: AppKey,
  message: Uint8Array,
): Result<AppKeySignature, InvalidAppKeyError> =>
  Result.try({
    try: () => ML_DSA_65_SIGNER.sign(message, appKey.secretKey),
    catch: (cause) =>
      new InvalidAppKeyError({
        message: "The App key cannot sign. Derive it again with deriveAppKey.",
        cause,
      }),
  }).map((signature) => ({
    signature,
    precompileInput: ML_DSA_65_SIGNER.encodeInput(appKey.publicKey, signature, message),
  }));
