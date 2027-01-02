import { panic, Result } from "better-result";
import { bytesToHex, hexToBytes } from "viem";
import { resultDigest } from "../digest/result-digest.ts";
import { committeeKeyHash, committeeKeyPair } from "../keys/committee.ts";
import type { CommitteeNode } from "../keys/committee.ts";
import { ML_DSA_65_SIGNER } from "../keys/ml-dsa-65.ts";
import { isHex, parseVectorFile, VECTOR_FILE_FORMAT, VECTOR_FILE_VERSION } from "./file.ts";
import type { Hex, VectorFile, VectorFileError } from "./file.ts";
import { ML_DSA_65_PRECOMPILE, PRECOMPILE_VALID } from "./precompile-signatures.ts";
import { RESULT_DIGEST_CASES } from "./result-digests.ts";
import type { ResultDigestCase } from "./result-digests.ts";

export const COMMITTEE_SIGNATURES_SUITE = "committee-signatures";

export type CommitteeSignatureVector = {
  readonly name: string;
  readonly node: CommitteeNode;
  readonly seed: Hex;
  readonly publicKey: Hex;
  readonly keyHash: Hex;
  readonly result: string;
  readonly message: Hex;
  readonly signature: Hex;
  readonly precompile: typeof ML_DSA_65_PRECOMPILE;
  readonly input: Hex;
  readonly output: typeof PRECOMPILE_VALID;
};

export type CommitteeSignatureCase = {
  readonly name: string;
  readonly node: CommitteeNode;
  readonly seed: Uint8Array;
  readonly result: ResultDigestCase;
};

const isNode = (value: unknown): value is CommitteeNode =>
  value === 1 || value === 2 || value === 3;

export const isCommitteeSignatureVector = (item: unknown): item is CommitteeSignatureVector =>
  typeof item === "object" &&
  item !== null &&
  "name" in item &&
  typeof item.name === "string" &&
  "node" in item &&
  isNode(item.node) &&
  "seed" in item &&
  isHex(item.seed) &&
  "publicKey" in item &&
  isHex(item.publicKey) &&
  "keyHash" in item &&
  isHex(item.keyHash) &&
  "result" in item &&
  typeof item.result === "string" &&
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

const digestOf = (result: ResultDigestCase): Uint8Array =>
  resultDigest(result).match({
    ok: (digest) => hexToBytes(digest),
    err: (error) => panic(`The "${result.name}" result case has a bad field. ${error.message}`),
  });

export const committeeSignatureVector = (
  testCase: CommitteeSignatureCase,
): CommitteeSignatureVector => {
  const { publicKey, secretKey } = committeeKeyPair(testCase.seed);
  const message = digestOf(testCase.result);
  const signature = Result.try(() => ML_DSA_65_SIGNER.sign(message, secretKey)).match({
    ok: (signed) => signed,
    err: (error) => panic(`The "${testCase.name}" case cannot sign.`, error.cause),
  });
  return {
    name: testCase.name,
    node: testCase.node,
    seed: bytesToHex(testCase.seed),
    publicKey: bytesToHex(publicKey),
    keyHash: committeeKeyHash(publicKey),
    result: testCase.result.name,
    message: bytesToHex(message),
    signature: bytesToHex(signature),
    precompile: ML_DSA_65_PRECOMPILE,
    input: bytesToHex(ML_DSA_65_SIGNER.encodeInput(publicKey, signature, message)),
    output: PRECOMPILE_VALID,
  };
};

const TESTNET_TRANSACT =
  RESULT_DIGEST_CASES[0] ?? panic("The result digest cases have no first case.");

const seedOf = (byte: number): Uint8Array => new Uint8Array(32).fill(byte);

export const COMMITTEE_SIGNATURE_CASES: ReadonlyArray<CommitteeSignatureCase> = [
  {
    name: "test node 1 (seed 0x11) signs the testnet transact result",
    node: 1,
    seed: seedOf(0x11),
    result: TESTNET_TRANSACT,
  },
  {
    name: "test node 2 (seed 0x12) signs the testnet transact result",
    node: 2,
    seed: seedOf(0x12),
    result: TESTNET_TRANSACT,
  },
  {
    name: "test node 3 (seed 0x13) signs the testnet transact result",
    node: 3,
    seed: seedOf(0x13),
    result: TESTNET_TRANSACT,
  },
];

export const committeeSignatureVectorFile = (
  cases: ReadonlyArray<CommitteeSignatureCase>,
): VectorFile<CommitteeSignatureVector> => ({
  format: VECTOR_FILE_FORMAT,
  version: VECTOR_FILE_VERSION,
  suite: COMMITTEE_SIGNATURES_SUITE,
  description:
    "ML-DSA-65 signatures of a test Committee over a signed result digest. `keyHash` = keccak256(publicKey) is the value that CommitteeVerifier stores for the node. `message` is the `digest` of the result-digests vector named in `result`. `input` is the ML-DSA-65 precompile calldata that returns `output`. The seeds are public test seeds.",
  vectors: cases.map(committeeSignatureVector),
});

export const parseCommitteeSignatureVectors = (
  json: string,
): Result<ReadonlyArray<CommitteeSignatureVector>, VectorFileError> =>
  parseVectorFile(json, COMMITTEE_SIGNATURES_SUITE, isCommitteeSignatureVector).map(
    (file) => file.vectors,
  );
