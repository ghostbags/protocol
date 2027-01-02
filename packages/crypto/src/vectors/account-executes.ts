import { panic, Result } from "better-result";
import { encodeFunctionData, parseAbi, stringToHex } from "viem";
import {
  accountExecuteDigest,
  accountExecuteSignature,
  encodeAccountExecute,
} from "../digest/account-execute.ts";
import type { AccountExecuteFields } from "../digest/account-execute.ts";
import {
  accountKeyLabel,
  deriveAccountKey,
  MAX_ACCOUNT_KEY_INDEX,
  signWithAccountKey,
} from "../keys/account-key.ts";
import { APP_KEY_HKDF_SALT } from "../keys/app-key.ts";
import { isHex, parseVectorFile, VECTOR_FILE_FORMAT, VECTOR_FILE_VERSION } from "./file.ts";
import type { Hex, VectorFile, VectorFileError } from "./file.ts";
import { ML_DSA_65_PRECOMPILE, PRECOMPILE_VALID } from "./precompile-signatures.ts";

export const ACCOUNT_EXECUTES_SUITE = "account-executes";

export type AccountExecuteVector = {
  readonly name: string;
  readonly chainId: string;
  readonly account: Hex;
  readonly to: Hex;
  readonly value: string;
  readonly data: Hex;
  readonly nonce: string;
  readonly bagSeed: Hex;
  readonly accountKeyIndex: number;
  readonly salt: Hex;
  readonly label: string;
  readonly accountKeySeed: Hex;
  readonly publicKey: Hex;
  readonly publicKeyHash: Hex;
  readonly encoded: Hex;
  readonly digest: Hex;
  readonly mlDsaSignature: Hex;
  readonly signature: Hex;
  readonly precompile: typeof ML_DSA_65_PRECOMPILE;
  readonly input: Hex;
  readonly output: typeof PRECOMPILE_VALID;
};

export type AccountExecuteCase = AccountExecuteFields & {
  readonly name: string;
  readonly bagSeed: Uint8Array;
  readonly accountKeyIndex: number;
};

const isDecimal = (value: unknown): value is string =>
  typeof value === "string" && /^(?:0|[1-9][0-9]*)$/.test(value);

const isSizedHex = (value: unknown, bytes: number): value is Hex =>
  isHex(value) && value.length === 2 + bytes * 2;

const isIndex = (value: unknown): value is number =>
  typeof value === "number" &&
  Number.isInteger(value) &&
  value >= 0 &&
  value <= MAX_ACCOUNT_KEY_INDEX;

export const isAccountExecuteVector = (item: unknown): item is AccountExecuteVector =>
  typeof item === "object" &&
  item !== null &&
  "name" in item &&
  typeof item.name === "string" &&
  "chainId" in item &&
  isDecimal(item.chainId) &&
  "account" in item &&
  isSizedHex(item.account, 20) &&
  "to" in item &&
  isSizedHex(item.to, 20) &&
  "value" in item &&
  isDecimal(item.value) &&
  "data" in item &&
  isHex(item.data) &&
  "nonce" in item &&
  isDecimal(item.nonce) &&
  "bagSeed" in item &&
  isSizedHex(item.bagSeed, 32) &&
  "accountKeyIndex" in item &&
  isIndex(item.accountKeyIndex) &&
  "salt" in item &&
  isHex(item.salt) &&
  "label" in item &&
  typeof item.label === "string" &&
  "accountKeySeed" in item &&
  isSizedHex(item.accountKeySeed, 32) &&
  "publicKey" in item &&
  isSizedHex(item.publicKey, 1952) &&
  "publicKeyHash" in item &&
  isSizedHex(item.publicKeyHash, 32) &&
  "encoded" in item &&
  isHex(item.encoded) &&
  "digest" in item &&
  isSizedHex(item.digest, 32) &&
  "mlDsaSignature" in item &&
  isSizedHex(item.mlDsaSignature, 3309) &&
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

const fromHex = (hex: Hex): Uint8Array =>
  Uint8Array.from(hex.slice(2).match(/../g) ?? [], (pair) => Number.parseInt(pair, 16));

export const accountExecuteVector = (testCase: AccountExecuteCase): AccountExecuteVector =>
  Result.gen(function* () {
    const key = yield* deriveAccountKey(testCase.bagSeed, testCase.accountKeyIndex);
    const encoded = yield* encodeAccountExecute(testCase);
    const digest = yield* accountExecuteDigest(testCase);
    const signed = yield* signWithAccountKey(key, fromHex(digest));
    return Result.ok({
      name: testCase.name,
      chainId: testCase.chainId.toString(),
      account: testCase.account,
      to: testCase.call.to,
      value: testCase.call.value.toString(),
      data: testCase.call.data,
      nonce: testCase.nonce.toString(),
      bagSeed: toHex(testCase.bagSeed),
      accountKeyIndex: key.index,
      salt: stringToHex(APP_KEY_HKDF_SALT),
      label: accountKeyLabel(key.index),
      accountKeySeed: toHex(key.seed),
      publicKey: toHex(key.publicKey),
      publicKeyHash: key.publicKeyHash,
      encoded,
      digest,
      mlDsaSignature: toHex(signed.signature),
      signature: accountExecuteSignature(key.publicKey, signed.signature),
      precompile: ML_DSA_65_PRECOMPILE,
      input: toHex(signed.precompileInput),
      output: PRECOMPILE_VALID,
    } as const);
  }).match({
    ok: (vector) => vector,
    err: (error) =>
      panic(`The "${testCase.name}" test vector case is invalid: ${error.message}`, error),
  });

const ERC20_ABI = parseAbi(["function transfer(address to, uint256 amount) returns (bool)"]);
const LOCAL_ACCOUNT_A: Hex = "0xacc0000000000000000000000000000000000001";
const LOCAL_ACCOUNT_B: Hex = "0xacc0000000000000000000000000000000000002";
const LOCAL_TOKEN: Hex = "0x70c0000000000000000000000000000000000001";
const RECEIVER: Hex = "0x00000000000000000000000000000000000b0b01";
const BAG_SEED_A = new Uint8Array(32).fill(0x03);
const BAG_SEED_B = Uint8Array.from({ length: 32 }, (_, at) => at);

const transferData = (amount: bigint): Hex =>
  encodeFunctionData({ abi: ERC20_ABI, functionName: "transfer", args: [RECEIVER, amount] });

export const ACCOUNT_EXECUTE_CASES: ReadonlyArray<AccountExecuteCase> = [
  {
    name: "account key 0 sends 250000 token units with nonce 0 on a local chain",
    chainId: 31_337n,
    account: LOCAL_ACCOUNT_A,
    call: { to: LOCAL_TOKEN, value: 0n, data: transferData(250_000n) },
    nonce: 0n,
    bagSeed: BAG_SEED_A,
    accountKeyIndex: 0,
  },
  {
    name: "account key 0 sends 1 wei with no call data and nonce 1 on a local chain",
    chainId: 31_337n,
    account: LOCAL_ACCOUNT_A,
    call: { to: RECEIVER, value: 1n, data: "0x" },
    nonce: 1n,
    bagSeed: BAG_SEED_A,
    accountKeyIndex: 0,
  },
  {
    name: "account key 4294967295 of bag seed 0x00..1f sends tokens with nonce 0",
    chainId: 31_337n,
    account: LOCAL_ACCOUNT_B,
    call: { to: LOCAL_TOKEN, value: 0n, data: transferData(1n) },
    nonce: 0n,
    bagSeed: BAG_SEED_B,
    accountKeyIndex: MAX_ACCOUNT_KEY_INDEX,
  },
];

export const accountExecuteVectorFile = (
  cases: ReadonlyArray<AccountExecuteCase>,
): VectorFile<AccountExecuteVector> => ({
  format: VECTOR_FILE_FORMAT,
  version: VECTOR_FILE_VERSION,
  suite: ACCOUNT_EXECUTES_SUITE,
  description:
    'GhostAccount execute signatures. The account key seed = HKDF-SHA-512(bagSeed, salt, label, 32 bytes). `encoded` = "GhostBags.v1.execute" ‖ keccak256("GhostBags.v1" ‖ chainId ‖ account) ‖ to ‖ value (uint256) ‖ keccak256(data) ‖ nonce (uint256), and `digest` = keccak256(encoded). The account key signs `digest`. `signature` = abi.encode(bytes publicKey, bytes mlDsaSignature) is the signature argument of execute, and `input` is the ML-DSA-65 precompile calldata that returns `output`.',
  vectors: cases.map(accountExecuteVector),
});

export const parseAccountExecuteVectors = (
  json: string,
): Result<ReadonlyArray<AccountExecuteVector>, VectorFileError> =>
  parseVectorFile(json, ACCOUNT_EXECUTES_SUITE, isAccountExecuteVector).map((file) => file.vectors);
