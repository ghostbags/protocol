import { panic, Result } from "better-result";
import { bytesToHex, hexToBytes, keccak256 } from "viem";
import { appChangeDigest, encodeAppChange } from "../digest/app-change.ts";
import type { AppChangeFields } from "../digest/app-change.ts";
import { deriveAppKey, MAX_APP_KEY_INDEX, signWithAppKey } from "../keys/app-key.ts";
import { isHex, parseVectorFile, VECTOR_FILE_FORMAT, VECTOR_FILE_VERSION } from "./file.ts";
import type { Hex, VectorFile, VectorFileError } from "./file.ts";
import { ML_DSA_65_PRECOMPILE, PRECOMPILE_VALID } from "./precompile-signatures.ts";

export const APP_CHANGES_SUITE = "app-changes";

export type AppChangeVector = {
  readonly name: string;
  readonly chainId: string;
  readonly ghostPass: Hex;
  readonly appId: string;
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

export type AppChangeCase = AppChangeFields & {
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

export const isAppChangeVector = (item: unknown): item is AppChangeVector =>
  typeof item === "object" &&
  item !== null &&
  "name" in item &&
  typeof item.name === "string" &&
  "chainId" in item &&
  isDecimal(item.chainId) &&
  "ghostPass" in item &&
  isSizedHex(item.ghostPass, 20) &&
  "appId" in item &&
  isDecimal(item.appId) &&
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

export const appChangeVector = (testCase: AppChangeCase): AppChangeVector =>
  Result.gen(function* () {
    const key = yield* deriveAppKey(testCase.bagSeed, testCase.appKeyIndex);
    const encoded = yield* encodeAppChange(testCase);
    const digest = yield* appChangeDigest(testCase);
    const signed = yield* signWithAppKey(key, hexToBytes(digest));
    const publicKey = bytesToHex(key.publicKey);
    return Result.ok({
      name: testCase.caseName,
      chainId: testCase.chainId.toString(),
      ghostPass: testCase.ghostPass,
      appId: testCase.appId.toString(),
      feeRecipient: testCase.feeRecipient,
      feeBps: testCase.feeBps,
      nonce: testCase.nonce.toString(),
      bagSeed: bytesToHex(testCase.bagSeed),
      appKeyIndex: key.index,
      appKeySeed: bytesToHex(key.seed),
      publicKey,
      publicKeyHash: keccak256(publicKey),
      encoded,
      digest,
      signature: bytesToHex(signed.signature),
      precompile: ML_DSA_65_PRECOMPILE,
      input: bytesToHex(signed.precompileInput),
      output: PRECOMPILE_VALID,
    } as const);
  }).match({
    ok: (vector) => vector,
    err: (error) =>
      panic(`The "${testCase.caseName}" test vector case is invalid: ${error.message}`, error),
  });

const LOCAL_GHOST_PASS: Hex = "0x5eed0000000000000000000000000000000000a1";
const FIRST_RECIPIENT: Hex = "0x00000000000000000000000000000000000fee01";
const SECOND_RECIPIENT: Hex = "0x00000000000000000000000000000000000fee02";
const BAG_SEED = new Uint8Array(32).fill(0x03);

const localChange = {
  chainId: 31_337n,
  ghostPass: LOCAL_GHOST_PASS,
  appId: 1n,
  bagSeed: BAG_SEED,
  appKeyIndex: 0,
} as const;

export const APP_CHANGE_CASES: ReadonlyArray<AppChangeCase> = [
  {
    ...localChange,
    caseName: "app key 0 lowers the fee of App 1 from 30 to 10 basis points with nonce 1",
    feeRecipient: FIRST_RECIPIENT,
    feeBps: 10,
    nonce: 1n,
  },
  {
    ...localChange,
    caseName:
      "app key 0 raises the fee of App 1 to 20 basis points and moves its fees with nonce 2",
    feeRecipient: SECOND_RECIPIENT,
    feeBps: 20,
    nonce: 2n,
  },
  {
    ...localChange,
    caseName: "app key 0 keeps the fee of 20 basis points and moves the fees back with nonce 3",
    feeRecipient: FIRST_RECIPIENT,
    feeBps: 20,
    nonce: 3n,
  },
  {
    ...localChange,
    caseName: "app key 0 lowers the fee of App 1 to 5 basis points with nonce 3",
    feeRecipient: SECOND_RECIPIENT,
    feeBps: 5,
    nonce: 3n,
  },
  {
    ...localChange,
    caseName: "app key 0 signs a fee of 31 basis points, which is over the limit",
    feeRecipient: FIRST_RECIPIENT,
    feeBps: 31,
    nonce: 1n,
  },
  {
    ...localChange,
    caseName: "app key 1 signs a change of App 1, which has app key 0",
    feeRecipient: SECOND_RECIPIENT,
    feeBps: 0,
    nonce: 1n,
    appKeyIndex: 1,
  },
];

export const appChangeVectorFile = (
  cases: ReadonlyArray<AppChangeCase>,
): VectorFile<AppChangeVector> => ({
  format: VECTOR_FILE_FORMAT,
  version: VECTOR_FILE_VERSION,
  suite: APP_CHANGES_SUITE,
  description:
    'GhostPass App changes. `encoded` = "GhostBags.v1.changeApp" ‖ keccak256("GhostBags.v1" ‖ chainId ‖ ghostPass) ‖ appId (uint256) ‖ feeRecipient ‖ feeBps (uint16) ‖ nonce (uint256), and `digest` = keccak256(encoded). `nonce` is the App nonce that GhostPass stores before the change. The App key signs `digest`, and `input` is the ML-DSA-65 precompile calldata that returns `output`.',
  vectors: cases.map(appChangeVector),
});

export const parseAppChangeVectors = (
  json: string,
): Result<ReadonlyArray<AppChangeVector>, VectorFileError> =>
  parseVectorFile(json, APP_CHANGES_SUITE, isAppChangeVector).map((file) => file.vectors);
