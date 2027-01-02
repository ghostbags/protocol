import type { Result } from "better-result";
import { panic } from "better-result";
import { bytesToHex } from "viem";
import {
  ADMIN_ACTIONS,
  adminActionCode,
  adminActionData,
  adminActionDigest,
} from "../admin/admin-action.ts";
import type { AdminActionFields, AdminActionKind } from "../admin/admin-action.ts";
import { signAdminAction } from "../admin/admin-key.ts";
import { committeeKeyHash, committeeKeyPair } from "../keys/committee.ts";
import { isHex, parseVectorFile, VECTOR_FILE_FORMAT, VECTOR_FILE_VERSION } from "./file.ts";
import type { Hex, VectorFile, VectorFileError } from "./file.ts";
import { PRECOMPILE_VALID, SLH_DSA_PRECOMPILE } from "./precompile-signatures.ts";

export const ADMIN_ACTIONS_SUITE = "admin-actions";

export type AdminActionVector = {
  readonly name: string;
  readonly chainId: string;
  readonly admin: Hex;
  readonly nonce: string;
  readonly action: AdminActionKind;
  readonly code: number;
  readonly data: Hex;
  readonly digest: Hex;
  readonly seed: Hex;
  readonly publicKey: Hex;
  readonly signature: Hex;
  readonly precompile: typeof SLH_DSA_PRECOMPILE;
  readonly input: Hex;
  readonly output: typeof PRECOMPILE_VALID;
};

export type AdminActionCase = AdminActionFields & { readonly name: string };

const isActionKind = (value: unknown): value is AdminActionKind =>
  ADMIN_ACTIONS.some((kind) => kind === value);

const isDecimal = (value: unknown): value is string =>
  typeof value === "string" && /^(?:0|[1-9][0-9]*)$/.test(value);

export const isAdminActionVector = (item: unknown): item is AdminActionVector =>
  typeof item === "object" &&
  item !== null &&
  "name" in item &&
  typeof item.name === "string" &&
  "chainId" in item &&
  isDecimal(item.chainId) &&
  "admin" in item &&
  isHex(item.admin) &&
  "nonce" in item &&
  isDecimal(item.nonce) &&
  "action" in item &&
  isActionKind(item.action) &&
  "code" in item &&
  typeof item.code === "number" &&
  "data" in item &&
  isHex(item.data) &&
  "digest" in item &&
  isHex(item.digest) &&
  "seed" in item &&
  isHex(item.seed) &&
  "publicKey" in item &&
  isHex(item.publicKey) &&
  "signature" in item &&
  isHex(item.signature) &&
  "precompile" in item &&
  item.precompile === SLH_DSA_PRECOMPILE &&
  "input" in item &&
  isHex(item.input) &&
  "output" in item &&
  item.output === PRECOMPILE_VALID;

export const ADMIN_TEST_SEED = new Uint8Array(48).fill(0x0a);

const unwrapCase = <T>(name: string, result: Result<T, { readonly message: string }>): T =>
  result.match({
    ok: (value) => value,
    err: (error) => panic(`The "${name}" admin action case is bad. ${error.message}`),
  });

export const adminActionVector = (testCase: AdminActionCase): AdminActionVector => {
  const signed = unwrapCase(testCase.name, signAdminAction(ADMIN_TEST_SEED, testCase));
  return {
    name: testCase.name,
    chainId: testCase.chainId.toString(),
    admin: testCase.admin,
    nonce: testCase.nonce.toString(),
    action: testCase.action.kind,
    code: adminActionCode(testCase.action),
    data: unwrapCase(testCase.name, adminActionData(testCase.action)),
    digest: signed.digest,
    seed: bytesToHex(ADMIN_TEST_SEED),
    publicKey: signed.publicKey,
    signature: signed.signature,
    precompile: SLH_DSA_PRECOMPILE,
    input: signed.input,
    output: PRECOMPILE_VALID,
  };
};

const LOCAL_ADMIN: Hex = "0x5eed0000000000000000000000000000000000ad";
const TEST_TOKEN_1: Hex = "0x5eed0000000000000000000000000000000070c1";
const TEST_TOKEN_2: Hex = "0x5eed0000000000000000000000000000000070c2";

const testKeyHash = (byte: number): Hex =>
  committeeKeyHash(committeeKeyPair(new Uint8Array(32).fill(byte)).publicKey);

const localCase = (
  name: string,
  nonce: bigint,
  action: AdminActionFields["action"],
): AdminActionCase => ({
  name,
  chainId: 31_337n,
  admin: LOCAL_ADMIN,
  nonce,
  action,
});

const LIMITS_CHANGE = localCase("schedule new limits", 3n, {
  kind: "setLimits",
  minShield: 200_000n,
  maxShield: 50_000_000n,
  poolCap: 1_000_000_000n,
});

const LIMITS_CHANGE_ID = unwrapCase(LIMITS_CHANGE.name, adminActionDigest(LIMITS_CHANGE));

export const ADMIN_ACTION_CASES: ReadonlyArray<AdminActionCase> = [
  localCase("pause new shields", 1n, { kind: "pause" }),
  localCase("unpause new shields", 2n, { kind: "unpause" }),
  LIMITS_CHANGE,
  localCase("schedule a protocol fee of 20 bps", 4n, {
    kind: "setProtocolFee",
    protocolFeeBps: 20,
  }),
  localCase("schedule the approval of test token 2", 5n, {
    kind: "setToken",
    token: TEST_TOKEN_2,
    approved: true,
  }),
  localCase("schedule the removal of test token 1", 6n, {
    kind: "setToken",
    token: TEST_TOKEN_1,
    approved: false,
  }),
  localCase("schedule the test Committee keys (seeds 0x11, 0x12, 0x13)", 7n, {
    kind: "setCommitteeKeys",
    keyHashes: [testKeyHash(0x11), testKeyHash(0x12), testKeyHash(0x13)],
  }),
  localCase("schedule a test Screener key (seed 0x21)", 8n, {
    kind: "setScreenerKey",
    keyHash: testKeyHash(0x21),
  }),
  localCase("cancel the new limits", 9n, { kind: "cancel", actionId: LIMITS_CHANGE_ID }),
];

export const adminActionVectorFile = (
  cases: ReadonlyArray<AdminActionCase>,
): VectorFile<AdminActionVector> => ({
  format: VECTOR_FILE_FORMAT,
  version: VECTOR_FILE_VERSION,
  suite: ADMIN_ACTIONS_SUITE,
  description:
    'GhostAdmin actions signed with a test SLH-DSA-SHA2-128s Admin key (public seed 0x0a x 48). `code` is the action number, `data` the ABI-encoded parameters, and `digest` = keccak256("GhostBags.v1.admin" ‖ keccak256("GhostBags.v1" ‖ chainId ‖ admin) ‖ code ‖ keccak256(data) ‖ nonce), packed. `input` is the SLH-DSA precompile calldata (publicKey ‖ digest ‖ signature) that returns `output`. chainId and nonce are decimal strings.',
  vectors: cases.map(adminActionVector),
});

export const parseAdminActionVectors = (
  json: string,
): Result<ReadonlyArray<AdminActionVector>, VectorFileError> =>
  parseVectorFile(json, ADMIN_ACTIONS_SUITE, isAdminActionVector).map((file) => file.vectors);
