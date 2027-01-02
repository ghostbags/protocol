import { xchacha20poly1305 } from "@noble/ciphers/chacha.js";
import { argon2idAsync } from "@noble/hashes/argon2.js";
import { panic, Result, TaggedError } from "better-result";
import { bytesToHex, hexToBytes } from "viem";
import { checkBagSeed } from "../keys/app-key.ts";
import type { InvalidBagSeedError } from "../keys/app-key.ts";
import { isHex } from "../vectors/file.ts";
import type { Hex } from "../vectors/file.ts";
import type { RandomBytes } from "./bag-seed.ts";

export const ENCRYPTED_BAG_SEED_FORMAT = "ghostbags-encrypted-bag-seed";
export const ENCRYPTED_BAG_SEED_VERSION = 1;
export const ARGON2_VERSION = 0x13;
export const SEED_STORE_SALT_LENGTH = 16;
export const SEED_STORE_NONCE_LENGTH = 24;
export const SEED_STORE_KEY_LENGTH = 32;
export const SEED_STORE_CIPHERTEXT_LENGTH = 48;
export const MAX_SEED_STORE_MEMORY_KIB = 262_144;
export const MAX_SEED_STORE_ITERATIONS = 16;
export const MAX_SEED_STORE_PARALLELISM = 16;

export type SeedStoreKdfCost = {
  readonly memoryKiB: number;
  readonly iterations: number;
  readonly parallelism: number;
};

export const DEFAULT_SEED_STORE_KDF: SeedStoreKdfCost = {
  memoryKiB: 65_536,
  iterations: 3,
  parallelism: 4,
};

export type EncryptedBagSeed = {
  readonly format: typeof ENCRYPTED_BAG_SEED_FORMAT;
  readonly version: typeof ENCRYPTED_BAG_SEED_VERSION;
  readonly kdf: SeedStoreKdfCost & {
    readonly name: "argon2id";
    readonly version: typeof ARGON2_VERSION;
    readonly salt: Hex;
  };
  readonly cipher: {
    readonly name: "xchacha20-poly1305";
    readonly nonce: Hex;
  };
  readonly ciphertext: Hex;
};

export class InvalidPasswordError extends TaggedError("InvalidPasswordError")<{
  message: string;
}> {}

export class InvalidSeedStoreKdfError extends TaggedError("InvalidSeedStoreKdfError")<{
  field: keyof SeedStoreKdfCost;
  message: string;
}> {}

export class WrongPasswordError extends TaggedError("WrongPasswordError")<{
  message: string;
}> {}

export class InvalidEncryptedBagSeedError extends TaggedError("InvalidEncryptedBagSeedError")<{
  field: string;
  message: string;
}> {}

export type EncryptBagSeedParameters = {
  readonly seed: Uint8Array;
  readonly password: string;
  readonly randomBytes: RandomBytes;
  readonly kdf?: SeedStoreKdfCost;
};

export type EncryptBagSeedError =
  | InvalidBagSeedError
  | InvalidPasswordError
  | InvalidSeedStoreKdfError;

export type DecryptBagSeedParameters = {
  readonly encrypted: EncryptedBagSeed;
  readonly password: string;
};

export type DecryptBagSeedError = InvalidPasswordError | WrongPasswordError;

const ASSOCIATED_DATA = new TextEncoder().encode(
  `${ENCRYPTED_BAG_SEED_FORMAT}/${ENCRYPTED_BAG_SEED_VERSION}`,
);

const COST_LIMITS: ReadonlyArray<readonly [keyof SeedStoreKdfCost, number]> = [
  ["memoryKiB", MAX_SEED_STORE_MEMORY_KIB],
  ["iterations", MAX_SEED_STORE_ITERATIONS],
  ["parallelism", MAX_SEED_STORE_PARALLELISM],
];

const minimumCost = (cost: SeedStoreKdfCost, field: keyof SeedStoreKdfCost): number =>
  field === "memoryKiB" ? 8 * Math.max(1, cost.parallelism) : 1;

const isInRange = (value: number, minimum: number, maximum: number): boolean =>
  Number.isSafeInteger(value) && value >= minimum && value <= maximum;

const checkKdfCost = (
  cost: SeedStoreKdfCost,
): Result<SeedStoreKdfCost, InvalidSeedStoreKdfError> => {
  const bad = COST_LIMITS.find(
    ([field, maximum]) => !isInRange(cost[field], minimumCost(cost, field), maximum),
  );
  return bad === undefined
    ? Result.ok(cost)
    : Result.err(
        new InvalidSeedStoreKdfError({
          field: bad[0],
          message: `The Argon2id ${bad[0]} must be a whole number from ${minimumCost(cost, bad[0])} to ${bad[1]}, but it is ${cost[bad[0]]}.`,
        }),
      );
};

const passwordBytes = (password: string): Result<Uint8Array, InvalidPasswordError> =>
  password.length > 0
    ? Result.ok(new TextEncoder().encode(password.normalize("NFKC")))
    : Result.err(new InvalidPasswordError({ message: "The password is empty. Give a password." }));

const deriveKey = async (
  password: Uint8Array,
  salt: Uint8Array,
  cost: SeedStoreKdfCost,
): Promise<Uint8Array> =>
  (
    await Result.tryPromise(() =>
      argon2idAsync(password, salt, {
        m: cost.memoryKiB,
        t: cost.iterations,
        p: cost.parallelism,
        version: ARGON2_VERSION,
        dkLen: SEED_STORE_KEY_LENGTH,
      }),
    )
  ).match({
    ok: (key) => key,
    err: (error) => panic("Argon2id failed for costs that were checked.", error.cause),
  });

const sealSeed = (key: Uint8Array, nonce: Uint8Array, seed: Uint8Array): Uint8Array =>
  Result.try(() => xchacha20poly1305(key, nonce, ASSOCIATED_DATA).encrypt(seed)).match({
    ok: (ciphertext) => ciphertext,
    err: (error) => panic("XChaCha20-Poly1305 failed with a 32-byte key.", error.cause),
  });

const randomValue = (randomBytes: RandomBytes, length: number, name: string): Uint8Array => {
  const bytes = randomBytes(length);
  return bytes.length === length
    ? Uint8Array.from(bytes)
    : panic(`The random source gave ${bytes.length} bytes for the ${name}, not ${length}.`);
};

export const encryptBagSeed = async (
  parameters: EncryptBagSeedParameters,
): Promise<Result<EncryptedBagSeed, EncryptBagSeedError>> =>
  Result.gen(async function* () {
    const seed = yield* checkBagSeed(parameters.seed);
    const password = yield* passwordBytes(parameters.password);
    const cost = yield* checkKdfCost(parameters.kdf ?? DEFAULT_SEED_STORE_KDF);
    const salt = randomValue(parameters.randomBytes, SEED_STORE_SALT_LENGTH, "Argon2id salt");
    const nonce = randomValue(parameters.randomBytes, SEED_STORE_NONCE_LENGTH, "nonce");
    const key = await deriveKey(password, salt, cost);
    return Result.ok({
      format: ENCRYPTED_BAG_SEED_FORMAT,
      version: ENCRYPTED_BAG_SEED_VERSION,
      kdf: {
        name: "argon2id",
        version: ARGON2_VERSION,
        memoryKiB: cost.memoryKiB,
        iterations: cost.iterations,
        parallelism: cost.parallelism,
        salt: bytesToHex(salt),
      },
      cipher: { name: "xchacha20-poly1305", nonce: bytesToHex(nonce) },
      ciphertext: bytesToHex(sealSeed(key, nonce, seed)),
    } as const);
  });

const wrongPassword = (): WrongPasswordError =>
  new WrongPasswordError({
    message:
      "The bag seed cannot be decrypted. The password is wrong, or the stored bag seed was changed. Try the password again, or restore the bag from its 24-word backup.",
  });

const openSeed = (
  key: Uint8Array,
  encrypted: EncryptedBagSeed,
): Result<Uint8Array, WrongPasswordError> =>
  Result.try({
    try: () =>
      xchacha20poly1305(key, hexToBytes(encrypted.cipher.nonce), ASSOCIATED_DATA).decrypt(
        hexToBytes(encrypted.ciphertext),
      ),
    catch: wrongPassword,
  });

export const decryptBagSeed = async (
  parameters: DecryptBagSeedParameters,
): Promise<Result<Uint8Array, DecryptBagSeedError>> =>
  Result.gen(async function* () {
    const password = yield* passwordBytes(parameters.password);
    const { kdf } = parameters.encrypted;
    const key = await deriveKey(password, hexToBytes(kdf.salt), kdf);
    return openSeed(key, parameters.encrypted);
  });

export const formatEncryptedBagSeed = (encrypted: EncryptedBagSeed): string =>
  JSON.stringify(encrypted);

const fieldError = (field: string): InvalidEncryptedBagSeedError =>
  new InvalidEncryptedBagSeedError({
    field,
    message: `The stored bag seed has a bad "${field}", so it cannot be read. Restore the bag from its 24-word backup.`,
  });

type Fields = ReadonlyMap<string, unknown>;

const fieldsOf = (value: unknown): Fields | undefined =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? new Map<string, unknown>(Object.entries(value))
    : undefined;

const isHexOfLength = (value: unknown, length: number): value is Hex =>
  isHex(value) && value.length === 2 + 2 * length;

const isCost = (value: unknown, maximum: number): value is number =>
  typeof value === "number" && isInRange(value, 1, maximum);

type StoredKdf = EncryptedBagSeed["kdf"];

const checkKdf = (value: unknown): Result<StoredKdf, InvalidEncryptedBagSeedError> => {
  const fields = fieldsOf(value);
  if (fields === undefined) {
    return Result.err(fieldError("kdf"));
  }
  const [name, version, memoryKiB, iterations, parallelism, salt] = [
    "name",
    "version",
    "memoryKiB",
    "iterations",
    "parallelism",
    "salt",
  ].map((key) => fields.get(key));
  if (name !== "argon2id") {
    return Result.err(fieldError("kdf.name"));
  }
  if (version !== ARGON2_VERSION) {
    return Result.err(fieldError("kdf.version"));
  }
  if (!isCost(iterations, MAX_SEED_STORE_ITERATIONS)) {
    return Result.err(fieldError("kdf.iterations"));
  }
  if (!isCost(parallelism, MAX_SEED_STORE_PARALLELISM)) {
    return Result.err(fieldError("kdf.parallelism"));
  }
  if (!isCost(memoryKiB, MAX_SEED_STORE_MEMORY_KIB) || memoryKiB < 8 * parallelism) {
    return Result.err(fieldError("kdf.memoryKiB"));
  }
  if (!isHexOfLength(salt, SEED_STORE_SALT_LENGTH)) {
    return Result.err(fieldError("kdf.salt"));
  }
  return Result.ok({ name, version, memoryKiB, iterations, parallelism, salt });
};

const checkCipher = (
  value: unknown,
): Result<EncryptedBagSeed["cipher"], InvalidEncryptedBagSeedError> => {
  const fields = fieldsOf(value);
  if (fields?.get("name") !== "xchacha20-poly1305") {
    return Result.err(fieldError("cipher.name"));
  }
  const nonce = fields.get("nonce");
  return isHexOfLength(nonce, SEED_STORE_NONCE_LENGTH)
    ? Result.ok({ name: "xchacha20-poly1305", nonce })
    : Result.err(fieldError("cipher.nonce"));
};

const checkEnvelope = (value: unknown): Result<EncryptedBagSeed, InvalidEncryptedBagSeedError> =>
  Result.gen(function* () {
    const fields = fieldsOf(value);
    if (fields === undefined) {
      return Result.err(fieldError("$"));
    }
    if (fields.get("format") !== ENCRYPTED_BAG_SEED_FORMAT) {
      return Result.err(fieldError("format"));
    }
    if (fields.get("version") !== ENCRYPTED_BAG_SEED_VERSION) {
      return Result.err(fieldError("version"));
    }
    const kdf = yield* checkKdf(fields.get("kdf"));
    const cipher = yield* checkCipher(fields.get("cipher"));
    const ciphertext = fields.get("ciphertext");
    if (!isHexOfLength(ciphertext, SEED_STORE_CIPHERTEXT_LENGTH)) {
      return Result.err(fieldError("ciphertext"));
    }
    return Result.ok({
      format: ENCRYPTED_BAG_SEED_FORMAT,
      version: ENCRYPTED_BAG_SEED_VERSION,
      kdf,
      cipher,
      ciphertext,
    } as const);
  });

type ParsedJson = { readonly value: unknown };

export const parseEncryptedBagSeed = (
  text: string,
): Result<EncryptedBagSeed, InvalidEncryptedBagSeedError> =>
  Result.try({
    try: (): ParsedJson => ({ value: JSON.parse(text) }),
    catch: () => fieldError("$"),
  }).andThen(({ value }) => checkEnvelope(value));
