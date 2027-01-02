import { panic, Result } from "better-result";
import {
  APP_KEY_HKDF_SALT,
  appKeyLabel,
  deriveAppKey,
  MAX_APP_KEY_INDEX,
  signWithAppKey,
} from "../keys/app-key.ts";
import { isHex, parseVectorFile, VECTOR_FILE_FORMAT, VECTOR_FILE_VERSION } from "./file.ts";
import type { Hex, VectorFile, VectorFileError } from "./file.ts";
import { ML_DSA_65_PRECOMPILE, PRECOMPILE_VALID } from "./precompile-signatures.ts";

export const APP_KEYS_SUITE = "app-keys";

export type AppKeyVector = {
  readonly name: string;
  readonly bagSeed: Hex;
  readonly index: number;
  readonly salt: Hex;
  readonly label: string;
  readonly seed: Hex;
  readonly publicKey: Hex;
  readonly message: Hex;
  readonly signature: Hex;
  readonly precompile: typeof ML_DSA_65_PRECOMPILE;
  readonly input: Hex;
  readonly output: typeof PRECOMPILE_VALID;
};

export type AppKeyCase = {
  readonly name: string;
  readonly bagSeed: Uint8Array;
  readonly index: number;
  readonly message: Uint8Array;
};

const isIndex = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= MAX_APP_KEY_INDEX;

export const isAppKeyVector = (item: unknown): item is AppKeyVector =>
  typeof item === "object" &&
  item !== null &&
  "name" in item &&
  typeof item.name === "string" &&
  "bagSeed" in item &&
  isHex(item.bagSeed) &&
  "index" in item &&
  isIndex(item.index) &&
  "salt" in item &&
  isHex(item.salt) &&
  "label" in item &&
  typeof item.label === "string" &&
  "seed" in item &&
  isHex(item.seed) &&
  "publicKey" in item &&
  isHex(item.publicKey) &&
  "message" in item &&
  isHex(item.message) &&
  "signature" in item &&
  isHex(item.signature) &&
  "precompile" in item &&
  item.precompile === ML_DSA_65_PRECOMPILE &&
  "input" in item &&
  isHex(item.input) &&
  "output" in item &&
  item.output === PRECOMPILE_VALID;

const toHex = (bytes: Uint8Array): Hex =>
  `0x${Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")}`;

const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);

export const appKeyVector = (testCase: AppKeyCase): AppKeyVector =>
  Result.gen(function* () {
    const key = yield* deriveAppKey(testCase.bagSeed, testCase.index);
    const signed = yield* signWithAppKey(key, testCase.message);
    return Result.ok({
      name: testCase.name,
      bagSeed: toHex(testCase.bagSeed),
      index: key.index,
      salt: toHex(utf8(APP_KEY_HKDF_SALT)),
      label: appKeyLabel(key.index),
      seed: toHex(key.seed),
      publicKey: toHex(key.publicKey),
      message: toHex(testCase.message),
      signature: toHex(signed.signature),
      precompile: ML_DSA_65_PRECOMPILE,
      input: toHex(signed.precompileInput),
      output: PRECOMPILE_VALID,
    } as const);
  }).match({
    ok: (vector) => vector,
    err: (error) => panic(`The "${testCase.name}" test vector case is invalid: ${error.message}`),
  });

const MESSAGE = utf8("GhostBags.v1 app key test vector");
const BAG_SEED_A = new Uint8Array(32).fill(0x03);
const BAG_SEED_B = Uint8Array.from({ length: 32 }, (_, at) => at);

export const APP_KEY_CASES: ReadonlyArray<AppKeyCase> = [
  {
    name: "app key 0 of bag seed 0x03 signs a 32-byte message",
    bagSeed: BAG_SEED_A,
    index: 0,
    message: MESSAGE,
  },
  {
    name: "app key 1 of bag seed 0x03 signs a 32-byte message",
    bagSeed: BAG_SEED_A,
    index: 1,
    message: MESSAGE,
  },
  {
    name: "app key 4294967295 of bag seed 0x00..1f signs a 32-byte message",
    bagSeed: BAG_SEED_B,
    index: MAX_APP_KEY_INDEX,
    message: MESSAGE,
  },
];

export const appKeyVectorFile = (cases: ReadonlyArray<AppKeyCase>): VectorFile<AppKeyVector> => ({
  format: VECTOR_FILE_FORMAT,
  version: VECTOR_FILE_VERSION,
  suite: APP_KEYS_SUITE,
  description:
    "App ML-DSA-65 keys from a bag seed: seed = HKDF-SHA-512(bagSeed, salt, label, 32 bytes), then ML-DSA-65 key generation from the seed. Each signature is deterministic, and `input` is the ML-DSA-65 precompile calldata that returns `output`.",
  vectors: cases.map(appKeyVector),
});

export const parseAppKeyVectors = (
  json: string,
): Result<ReadonlyArray<AppKeyVector>, VectorFileError> =>
  parseVectorFile(json, APP_KEYS_SUITE, isAppKeyVector).map((file) => file.vectors);
