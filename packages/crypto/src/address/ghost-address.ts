import { sha3_256 } from "@noble/hashes/sha3.js";
import { bech32m } from "@scure/base";
import { Result, TaggedError } from "better-result";
import { bytesToHex, hexToBytes, keccak256 } from "viem";
import type { Hex } from "../vectors/file.ts";

export const GHOST_ADDRESS_PREFIX = "gb";
export const ORBINUM_ADDRESS_PREFIX = "orbpq";
export type AddressPrefix = typeof GHOST_ADDRESS_PREFIX | typeof ORBINUM_ADDRESS_PREFIX;

export const KEY_BUNDLE_VERSION = 1;
export const KEY_BUNDLE_LENGTH = 1265;
export const KEY_BUNDLE_OWNER_LENGTH = 48;
export const X_WING_PUBLIC_KEY_LENGTH = 1216;
export const ADDRESS_HASH_LABEL = "orbinum/v1/address";

const ADDRESS_HASH_LENGTH = 32;
const BECH32_MAX_LENGTH = 90;
const BECH32_TEXT = /^[a-z0-9]+1[qpzry9x8gf2tvdw0s3jn54khce6mua7l]{6,}$/;
const DIGEST_FIELD_MODULUS = 2_013_265_921;
const DIGEST_WORD_BYTES = 4;

export type KeyBundle = {
  readonly version: typeof KEY_BUNDLE_VERSION;
  readonly owner: string;
  readonly xWingPublicKey: Hex;
  readonly bytes: Hex;
};

export type InvalidAddressReason = "format" | "checksum" | "prefix" | "length" | "version";

export class InvalidGhostAddressError extends TaggedError("InvalidGhostAddressError")<{
  prefix: AddressPrefix;
  reason: InvalidAddressReason;
  message: string;
  cause?: unknown;
}> {}

export type InvalidKeyBundleReason = "hex" | "length" | "version" | "owner";

export class InvalidKeyBundleError extends TaggedError("InvalidKeyBundleError")<{
  reason: InvalidKeyBundleReason;
  length: number;
  message: string;
}> {}

export class KeyBundleMismatchError extends TaggedError("KeyBundleMismatchError")<{
  ghostAddress: string;
  message: string;
}> {}

export type CheckKeyBundleError =
  | InvalidGhostAddressError
  | InvalidKeyBundleError
  | KeyBundleMismatchError;

const ADDRESS_PROBLEMS: Readonly<Record<InvalidAddressReason, string>> = {
  format: "is not bech32m text",
  checksum: "fails the bech32m checksum, so a character is wrong",
  prefix: "has another prefix",
  length: "does not hold a 33-byte payload",
  version: "has an unknown version",
};

const addressError = (prefix: AddressPrefix, reason: InvalidAddressReason, cause?: unknown) =>
  new InvalidGhostAddressError({
    prefix,
    reason,
    message: `The address ${ADDRESS_PROBLEMS[reason]}. Expected a "${prefix}1" address; check that it was copied in full.`,
    cause,
  });

const KEY_BUNDLE_PROBLEMS: Readonly<Record<InvalidKeyBundleReason, string>> = {
  hex: "is not 0x-prefixed hex",
  length: `does not have ${KEY_BUNDLE_LENGTH} bytes`,
  version: `does not start with version ${KEY_BUNDLE_VERSION}`,
  owner: "has an owner that is not a canonical digest",
};

const keyBundleError = (reason: InvalidKeyBundleReason, length: number) =>
  new InvalidKeyBundleError({
    reason,
    length,
    message: `The key bundle ${KEY_BUNDLE_PROBLEMS[reason]}. Get the bundle again from its owner or the directory.`,
  });

const isMixedCase = (text: string): boolean =>
  text !== text.toLowerCase() && text !== text.toUpperCase();

const checkAddressText = (
  address: string,
  prefix: AddressPrefix,
): Result<string, InvalidGhostAddressError> => {
  const lower = address.toLowerCase();
  return isMixedCase(address) || lower.length > BECH32_MAX_LENGTH || !BECH32_TEXT.test(lower)
    ? Result.err(addressError(prefix, "format"))
    : Result.ok(lower);
};

type Decoded = { readonly prefix: string; readonly words: ReadonlyArray<number> };

const decodeChecksum = (
  text: string,
  prefix: AddressPrefix,
): Result<Decoded, InvalidGhostAddressError> =>
  Result.try({
    try: (): Decoded => bech32m.decode(text, BECH32_MAX_LENGTH),
    catch: (cause) => addressError(prefix, "checksum", cause),
  });

const payloadOf = (
  decoded: Decoded,
  prefix: AddressPrefix,
): Result<Uint8Array, InvalidGhostAddressError> => {
  if (decoded.prefix !== prefix) {
    return Result.err(addressError(prefix, "prefix"));
  }
  return Result.try({
    try: () => bech32m.fromWords([...decoded.words]),
    catch: (cause) => addressError(prefix, "length", cause),
  }).andThen((payload) =>
    payload.length === 1 + ADDRESS_HASH_LENGTH
      ? Result.ok(payload)
      : Result.err(addressError(prefix, "length")),
  );
};

const hashOf = (
  payload: Uint8Array,
  prefix: AddressPrefix,
): Result<Uint8Array, InvalidGhostAddressError> =>
  payload[0] === KEY_BUNDLE_VERSION
    ? Result.ok(payload.slice(1))
    : Result.err(addressError(prefix, "version"));

const decodeAddress = (
  address: string,
  prefix: AddressPrefix,
): Result<Uint8Array, InvalidGhostAddressError> =>
  checkAddressText(address, prefix)
    .andThen((text) => decodeChecksum(text, prefix))
    .andThen((decoded) => payloadOf(decoded, prefix))
    .andThen((payload) => hashOf(payload, prefix));

const encodeAddress = (prefix: AddressPrefix, hash: Uint8Array): string =>
  bech32m.encode(prefix, bech32m.toWords(Uint8Array.of(KEY_BUNDLE_VERSION, ...hash)));

export const parseGhostAddress = (address: string): Result<string, InvalidGhostAddressError> =>
  decodeAddress(address, GHOST_ADDRESS_PREFIX).map((hash) =>
    encodeAddress(GHOST_ADDRESS_PREFIX, hash),
  );

export const toOrbinumAddress = (ghostAddress: string): Result<string, InvalidGhostAddressError> =>
  decodeAddress(ghostAddress, GHOST_ADDRESS_PREFIX).map((hash) =>
    encodeAddress(ORBINUM_ADDRESS_PREFIX, hash),
  );

export const fromOrbinumAddress = (
  orbinumAddress: string,
): Result<string, InvalidGhostAddressError> =>
  decodeAddress(orbinumAddress, ORBINUM_ADDRESS_PREFIX).map((hash) =>
    encodeAddress(GHOST_ADDRESS_PREFIX, hash),
  );

const HEX_TEXT = /^0x(?:[0-9a-fA-F]{2})*$/;

const keyBundleBytes = (keyBundle: string): Result<Uint8Array, InvalidKeyBundleError> =>
  HEX_TEXT.test(keyBundle)
    ? Result.ok(hexToBytes(`0x${keyBundle.slice(2).toLowerCase()}`))
    : Result.err(keyBundleError("hex", keyBundle.length));

const isCanonicalDigest = (digest: Uint8Array): boolean => {
  const view = new DataView(digest.buffer, digest.byteOffset, digest.byteLength);
  return Array.from({ length: digest.length / DIGEST_WORD_BYTES }, (_, word) =>
    view.getUint32(word * DIGEST_WORD_BYTES, true),
  ).every((word) => word < DIGEST_FIELD_MODULUS);
};

const OWNER_END = 1 + KEY_BUNDLE_OWNER_LENGTH;

const readKeyBundle = (bytes: Uint8Array): Result<KeyBundle, InvalidKeyBundleError> => {
  if (bytes.length !== KEY_BUNDLE_LENGTH) {
    return Result.err(keyBundleError("length", bytes.length));
  }
  if (bytes[0] !== KEY_BUNDLE_VERSION) {
    return Result.err(keyBundleError("version", bytes.length));
  }
  const owner = bytes.slice(1, OWNER_END);
  return isCanonicalDigest(owner)
    ? Result.ok({
        version: KEY_BUNDLE_VERSION,
        owner: bytesToHex(owner).slice(2),
        xWingPublicKey: bytesToHex(bytes.slice(OWNER_END)),
        bytes: bytesToHex(bytes),
      })
    : Result.err(keyBundleError("owner", bytes.length));
};

export const parseKeyBundle = (keyBundle: string): Result<KeyBundle, InvalidKeyBundleError> =>
  keyBundleBytes(keyBundle).andThen(readKeyBundle);

const LABEL_BYTES = new TextEncoder().encode(ADDRESS_HASH_LABEL);

const addressHash = (bundle: KeyBundle): Uint8Array =>
  sha3_256(Uint8Array.of(LABEL_BYTES.length, ...LABEL_BYTES, ...hexToBytes(bundle.bytes)));

export const keyBundleAddressHash = (keyBundle: string): Result<Hex, InvalidKeyBundleError> =>
  parseKeyBundle(keyBundle).map((bundle) => bytesToHex(addressHash(bundle)));

export const ghostAddressOf = (keyBundle: string): Result<string, InvalidKeyBundleError> =>
  parseKeyBundle(keyBundle).map((bundle) =>
    encodeAddress(GHOST_ADDRESS_PREFIX, addressHash(bundle)),
  );

export const keyBundleCommitment = (keyBundle: string): Result<Hex, InvalidKeyBundleError> =>
  parseKeyBundle(keyBundle).map((bundle) => keccak256(bundle.bytes));

const sameBytes = (a: Uint8Array, b: Uint8Array): boolean =>
  a.length === b.length && a.every((byte, at) => byte === b[at]);

export type CheckKeyBundleParameters = {
  readonly ghostAddress: string;
  readonly keyBundle: string;
};

export const checkKeyBundle = ({
  ghostAddress,
  keyBundle,
}: CheckKeyBundleParameters): Result<KeyBundle, CheckKeyBundleError> =>
  Result.gen(function* () {
    const hash = yield* decodeAddress(ghostAddress, GHOST_ADDRESS_PREFIX);
    const bundle = yield* parseKeyBundle(keyBundle);
    return sameBytes(hash, addressHash(bundle))
      ? Result.ok(bundle)
      : Result.err(
          new KeyBundleMismatchError({
            ghostAddress: encodeAddress(GHOST_ADDRESS_PREFIX, hash),
            message: `The key bundle does not match the ghost address ${encodeAddress(GHOST_ADDRESS_PREFIX, hash)}. Do not pay with this bundle; get it again from a source you trust.`,
          }),
        );
  });
