import { panic, Result } from "better-result";
import { keccak256 } from "viem";
import { appRegistrationDigest, encodeAppRegistration } from "../digest/app-registration.ts";
import type { AppRegistrationFields } from "../digest/app-registration.ts";
import { deriveAppKey, MAX_APP_KEY_INDEX, signWithAppKey } from "../keys/app-key.ts";
import { isHex, parseVectorFile, VECTOR_FILE_FORMAT, VECTOR_FILE_VERSION } from "./file.ts";
import type { Hex, VectorFile, VectorFileError } from "./file.ts";
import { ML_DSA_65_PRECOMPILE, PRECOMPILE_VALID } from "./precompile-signatures.ts";

export const APP_REGISTRATIONS_SUITE = "app-registrations";

export type AppRegistrationVector = {
  readonly name: string;
  readonly chainId: string;
  readonly ghostPass: Hex;
  readonly holder: Hex;
  readonly appName: string;
  readonly feeRecipient: Hex;
  readonly feeBps: number;
  readonly nonce: string;
  readonly bagSeed: Hex;
  readonly appKeyIndex: number;
  readonly appKeySeed: Hex;
  readonly publicKey: Hex;
  readonly publicKeyHash: Hex;
  readonly encoded: Hex;
  readonly digest: Hex;
  readonly signature: Hex;
  readonly precompile: typeof ML_DSA_65_PRECOMPILE;
  readonly input: Hex;
  readonly output: typeof PRECOMPILE_VALID;
};

export type AppRegistrationCase = AppRegistrationFields & {
  readonly caseName: string;
  readonly bagSeed: Uint8Array;
  readonly appKeyIndex: number;
};

const isDecimal = (value: unknown): value is string =>
  typeof value === "string" && /^(?:0|[1-9][0-9]*)$/.test(value);

const isSizedHex = (value: unknown, bytes: number): value is Hex =>
  isHex(value) && value.length === 2 + bytes * 2;

const isUint16 = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 65_535;

const isIndex = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= MAX_APP_KEY_INDEX;

export const isAppRegistrationVector = (item: unknown): item is AppRegistrationVector =>
  typeof item === "object" &&
  item !== null &&
  "name" in item &&
  typeof item.name === "string" &&
  "chainId" in item &&
  isDecimal(item.chainId) &&
  "ghostPass" in item &&
  isSizedHex(item.ghostPass, 20) &&
  "holder" in item &&
  isSizedHex(item.holder, 20) &&
  "appName" in item &&
  typeof item.appName === "string" &&
  "feeRecipient" in item &&
  isSizedHex(item.feeRecipient, 20) &&
  "feeBps" in item &&
  isUint16(item.feeBps) &&
  "nonce" in item &&
  isDecimal(item.nonce) &&
  "bagSeed" in item &&
  isSizedHex(item.bagSeed, 32) &&
  "appKeyIndex" in item &&
  isIndex(item.appKeyIndex) &&
  "appKeySeed" in item &&
  isSizedHex(item.appKeySeed, 32) &&
  "publicKey" in item &&
  isSizedHex(item.publicKey, 1952) &&
  "publicKeyHash" in item &&
  isSizedHex(item.publicKeyHash, 32) &&
  "encoded" in item &&
  isHex(item.encoded) &&
  "digest" in item &&
  isSizedHex(item.digest, 32) &&
  "signature" in item &&
  isSizedHex(item.signature, 3309) &&
  "precompile" in item &&
  item.precompile === ML_DSA_65_PRECOMPILE &&
  "input" in item &&
  isHex(item.input) &&
  "output" in item &&
  item.output === PRECOMPILE_VALID;

const toHex = (bytes: Uint8Array): Hex =>
  `0x${Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")}`;

const fromHex = (hex: Hex): Uint8Array =>
  Uint8Array.from(hex.slice(2).match(/../g) ?? [], (pair) => Number.parseInt(pair, 16));

export const appRegistrationVector = (testCase: AppRegistrationCase): AppRegistrationVector =>
  Result.gen(function* () {
    const key = yield* deriveAppKey(testCase.bagSeed, testCase.appKeyIndex);
    const encoded = yield* encodeAppRegistration(testCase);
    const digest = yield* appRegistrationDigest(testCase);
    const signed = yield* signWithAppKey(key, fromHex(digest));
    const publicKey = toHex(key.publicKey);
    return Result.ok({
      name: testCase.caseName,
      chainId: testCase.chainId.toString(),
      ghostPass: testCase.ghostPass,
      holder: testCase.holder,
      appName: testCase.name,
      feeRecipient: testCase.feeRecipient,
      feeBps: testCase.feeBps,
      nonce: testCase.nonce.toString(),
      bagSeed: toHex(testCase.bagSeed),
      appKeyIndex: key.index,
      appKeySeed: toHex(key.seed),
      publicKey,
      publicKeyHash: keccak256(publicKey),
      encoded,
      digest,
      signature: toHex(signed.signature),
      precompile: ML_DSA_65_PRECOMPILE,
      input: toHex(signed.precompileInput),
      output: PRECOMPILE_VALID,
    } as const);
  }).match({
    ok: (vector) => vector,
    err: (error) =>
      panic(`The "${testCase.caseName}" test vector case is invalid: ${error.message}`, error),
  });

const LOCAL_GHOST_PASS: Hex = "0x5eed0000000000000000000000000000000000a1";
const HOLDER_A: Hex = "0x00000000000000000000000000000000000b0b01";
const HOLDER_B: Hex = "0x00000000000000000000000000000000000b0b02";
const FEE_RECIPIENT: Hex = "0x00000000000000000000000000000000000fee01";
const BAG_SEED = new Uint8Array(32).fill(0x03);

const localRegistration = {
  chainId: 31_337n,
  ghostPass: LOCAL_GHOST_PASS,
  feeRecipient: FEE_RECIPIENT,
  nonce: 0n,
  bagSeed: BAG_SEED,
} as const;

export const APP_REGISTRATION_CASES: ReadonlyArray<AppRegistrationCase> = [
  {
    ...localRegistration,
    caseName: "app key 0 registers an App with the largest fee on a local chain",
    holder: HOLDER_A,
    name: "Example Wallet",
    feeBps: 30,
    appKeyIndex: 0,
  },
  {
    ...localRegistration,
    caseName: "app key 1 registers an App with no fee on a local chain",
    holder: HOLDER_B,
    name: "Zero Fee Wallet",
    feeBps: 0,
    appKeyIndex: 1,
  },
  {
    ...localRegistration,
    caseName: "app key 1 signs a fee of 31 basis points, which is over the limit",
    holder: HOLDER_A,
    name: "Greedy Wallet",
    feeBps: 31,
    appKeyIndex: 1,
  },
  {
    ...localRegistration,
    caseName: "app key 0 signs a second App for another holder",
    holder: HOLDER_B,
    name: "Example Wallet Copy",
    feeBps: 30,
    appKeyIndex: 0,
  },
];

export const appRegistrationVectorFile = (
  cases: ReadonlyArray<AppRegistrationCase>,
): VectorFile<AppRegistrationVector> => ({
  format: VECTOR_FILE_FORMAT,
  version: VECTOR_FILE_VERSION,
  suite: APP_REGISTRATIONS_SUITE,
  description:
    'GhostPass App registrations. `encoded` = "GhostBags.v1.registerApp" ‖ keccak256("GhostBags.v1" ‖ chainId ‖ ghostPass) ‖ holder ‖ keccak256(appName) ‖ feeRecipient ‖ feeBps (uint16) ‖ nonce (uint256), and `digest` = keccak256(encoded). The App key signs `digest`, and `input` is the ML-DSA-65 precompile calldata that returns `output`.',
  vectors: cases.map(appRegistrationVector),
});

export const parseAppRegistrationVectors = (
  json: string,
): Result<ReadonlyArray<AppRegistrationVector>, VectorFileError> =>
  parseVectorFile(json, APP_REGISTRATIONS_SUITE, isAppRegistrationVector).map(
    (file) => file.vectors,
  );
