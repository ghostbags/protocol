import { panic, Result } from "better-result";
import { bytesToHex } from "viem";
import { bagSeedToMnemonic } from "../bag/mnemonic.ts";
import { BAG_ACCOUNT, openBag } from "../bag/open-bag.ts";
import {
  encryptBagSeed,
  parseEncryptedBagSeed,
  SEED_STORE_NONCE_LENGTH,
  SEED_STORE_SALT_LENGTH,
} from "../bag/seed-store.ts";
import type { EncryptedBagSeed } from "../bag/seed-store.ts";
import { isHex, parseVectorFile, VECTOR_FILE_FORMAT, VECTOR_FILE_VERSION } from "./file.ts";
import type { Hex, VectorFile, VectorFileError } from "./file.ts";

export const BAG_SEEDS_SUITE = "bag-seeds";

export type BagSeedVector = {
  readonly name: string;
  readonly seed: Hex;
  readonly mnemonic: string;
  readonly account: typeof BAG_ACCOUNT;
  readonly spendingKey: string;
  readonly owner: string;
  readonly selfChannel: string;
  readonly keyBundle: Hex;
  readonly password: string;
  readonly passwordBytes: Hex;
  readonly encrypted: EncryptedBagSeed;
};

export type BagSeedCase = {
  readonly name: string;
  readonly seed: Uint8Array;
  readonly password: string;
  readonly salt: Uint8Array;
  readonly nonce: Uint8Array;
};

const isLowerHex = (value: unknown, hexLength: number): value is string =>
  typeof value === "string" && new RegExp(`^[0-9a-f]{${hexLength}}$`).test(value);

const isEncrypted = (value: unknown): value is EncryptedBagSeed =>
  parseEncryptedBagSeed(JSON.stringify(value) ?? "").isOk();

export const isBagSeedVector = (item: unknown): item is BagSeedVector =>
  typeof item === "object" &&
  item !== null &&
  "name" in item &&
  typeof item.name === "string" &&
  "seed" in item &&
  isHex(item.seed) &&
  "mnemonic" in item &&
  typeof item.mnemonic === "string" &&
  "account" in item &&
  item.account === BAG_ACCOUNT &&
  "spendingKey" in item &&
  isLowerHex(item.spendingKey, 96) &&
  "owner" in item &&
  isLowerHex(item.owner, 96) &&
  "selfChannel" in item &&
  isLowerHex(item.selfChannel, 64) &&
  "keyBundle" in item &&
  isHex(item.keyBundle) &&
  "password" in item &&
  typeof item.password === "string" &&
  "passwordBytes" in item &&
  isHex(item.passwordBytes) &&
  "encrypted" in item &&
  isEncrypted(item.encrypted);

const fixedRandom =
  (testCase: BagSeedCase) =>
  (length: number): Uint8Array => {
    if (length === SEED_STORE_SALT_LENGTH) {
      return testCase.salt;
    }
    return length === SEED_STORE_NONCE_LENGTH
      ? testCase.nonce
      : panic(`The "${testCase.name}" case has no ${length} random bytes.`);
  };

export const bagSeedVector = async (testCase: BagSeedCase): Promise<BagSeedVector> =>
  (
    await Result.gen(async function* () {
      const mnemonic = yield* bagSeedToMnemonic(testCase.seed);
      const bag = yield* openBag(testCase.seed);
      const encrypted = yield* Result.await(
        encryptBagSeed({
          seed: testCase.seed,
          password: testCase.password,
          randomBytes: fixedRandom(testCase),
        }),
      );
      return Result.ok({
        name: testCase.name,
        seed: bytesToHex(testCase.seed),
        mnemonic,
        account: bag.account,
        spendingKey: bag.spendingKey,
        owner: bag.owner,
        selfChannel: bag.selfChannel,
        keyBundle: bag.keyBundle,
        password: testCase.password,
        passwordBytes: bytesToHex(new TextEncoder().encode(testCase.password.normalize("NFKC"))),
        encrypted,
      } as const);
    })
  ).match({
    ok: (vector) => vector,
    err: (error) => panic(`The "${testCase.name}" test vector case is invalid: ${error.message}`),
  });

const bytes = (length: number, first: number): Uint8Array =>
  Uint8Array.from({ length }, (_, at) => (first + at) % 256);

export const BAG_SEED_CASES: ReadonlyArray<BagSeedCase> = [
  {
    name: "bag seed 0x7f, the BIP-39 reference entropy, with an ASCII password",
    seed: new Uint8Array(32).fill(0x7f),
    password: "correct horse battery staple",
    salt: bytes(SEED_STORE_SALT_LENGTH, 0x00),
    nonce: bytes(SEED_STORE_NONCE_LENGTH, 0x10),
  },
  {
    name: "bag seed 0x03, the app-keys seed, with a decomposed Unicode password",
    seed: new Uint8Array(32).fill(0x03),
    password: "Pa\u0308sswort f\u00fcr die Tasche",
    salt: bytes(SEED_STORE_SALT_LENGTH, 0xf0),
    nonce: bytes(SEED_STORE_NONCE_LENGTH, 0x80),
  },
];

export const bagSeedVectorFile = async (
  cases: ReadonlyArray<BagSeedCase>,
): Promise<VectorFile<BagSeedVector>> => ({
  format: VECTOR_FILE_FORMAT,
  version: VECTOR_FILE_VERSION,
  suite: BAG_SEEDS_SUITE,
  description:
    "Bag seeds with their 24-word BIP-39 English backup, the keys of account 0 from @orbinum/crypto 0.3.1, and the bag seed encrypted with Argon2id (RFC 9106) and XChaCha20-Poly1305. `passwordBytes` is the UTF-8 of the NFKC form of `password`, the Argon2id password input.",
  vectors: await Promise.all(cases.map(bagSeedVector)),
});

export const parseBagSeedVectors = (
  json: string,
): Result<ReadonlyArray<BagSeedVector>, VectorFileError> =>
  parseVectorFile(json, BAG_SEEDS_SUITE, isBagSeedVector).map((file) => file.vectors);
