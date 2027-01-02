import { panic, Result } from "better-result";
import { bytesToHex, encodeAbiParameters, hexToBytes } from "viem";
import { SCREENING_DECISIONS, screeningDigest } from "../digest/screening.ts";
import type { ScreeningBatch, ScreeningDecision } from "../digest/screening.ts";
import { committeeKeyPair } from "../keys/committee.ts";
import { ML_DSA_65_SIGNER } from "../keys/ml-dsa-65.ts";
import { screenerPublicKey } from "../keys/screener.ts";
import { isHex, parseVectorFile, VECTOR_FILE_FORMAT, VECTOR_FILE_VERSION } from "./file.ts";
import type { Hex, VectorFile, VectorFileError } from "./file.ts";
import { ML_DSA_65_PRECOMPILE, PRECOMPILE_VALID } from "./precompile-signatures.ts";

export const SCREENING_BATCHES_SUITE = "screening-batches";

export type ScreeningBatchVector = {
  readonly name: string;
  readonly seed: Hex;
  readonly publicKey: Hex;
  readonly keyHash: Hex;
  readonly chainId: string;
  readonly pool: Hex;
  readonly decision: ScreeningDecision;
  readonly shieldIds: ReadonlyArray<string>;
  readonly digest: Hex;
  readonly signature: Hex;
  readonly screenerSignature: Hex;
  readonly precompile: typeof ML_DSA_65_PRECOMPILE;
  readonly input: Hex;
  readonly output: typeof PRECOMPILE_VALID;
};

export type ScreeningBatchCase = {
  readonly name: string;
  readonly seed: Uint8Array;
  readonly batch: ScreeningBatch;
};

const isDecimal = (value: unknown): value is string =>
  typeof value === "string" && /^(0|[1-9][0-9]*)$/.test(value);

const isDecision = (value: unknown): value is ScreeningDecision =>
  SCREENING_DECISIONS.some((decision) => decision === value);

const isDecimalList = (value: unknown): value is ReadonlyArray<string> =>
  Array.isArray(value) && value.every(isDecimal);

export const isScreeningBatchVector = (item: unknown): item is ScreeningBatchVector =>
  typeof item === "object" &&
  item !== null &&
  "name" in item &&
  typeof item.name === "string" &&
  "seed" in item &&
  isHex(item.seed) &&
  "publicKey" in item &&
  isHex(item.publicKey) &&
  "keyHash" in item &&
  isHex(item.keyHash) &&
  "chainId" in item &&
  isDecimal(item.chainId) &&
  "pool" in item &&
  isHex(item.pool) &&
  "decision" in item &&
  isDecision(item.decision) &&
  "shieldIds" in item &&
  isDecimalList(item.shieldIds) &&
  "digest" in item &&
  isHex(item.digest) &&
  "signature" in item &&
  isHex(item.signature) &&
  "screenerSignature" in item &&
  isHex(item.screenerSignature) &&
  "precompile" in item &&
  item.precompile === ML_DSA_65_PRECOMPILE &&
  "input" in item &&
  isHex(item.input) &&
  "output" in item &&
  item.output === PRECOMPILE_VALID;

const panicOnBadCase =
  (name: string) =>
  (error: Readonly<{ message: string }>): never =>
    panic(`The "${name}" screening case is bad. ${error.message}`);

export const screeningBatchVector = (testCase: ScreeningBatchCase): ScreeningBatchVector => {
  const fail = panicOnBadCase(testCase.name);
  const key = screenerPublicKey(testCase.seed).match({ ok: (value) => value, err: fail });
  const digest = screeningDigest(testCase.batch).match({ ok: (value) => value, err: fail });
  const { publicKey, secretKey } = committeeKeyPair(testCase.seed);
  const message = hexToBytes(digest);
  const signature = Result.try(() => ML_DSA_65_SIGNER.sign(message, secretKey)).match({
    ok: (signed) => bytesToHex(signed),
    err: (error) => panic(`The "${testCase.name}" case cannot sign.`, error.cause),
  });
  return {
    name: testCase.name,
    seed: bytesToHex(testCase.seed),
    publicKey: key.publicKey,
    keyHash: key.keyHash,
    chainId: testCase.batch.chainId.toString(),
    pool: testCase.batch.pool,
    decision: testCase.batch.decision,
    shieldIds: testCase.batch.shieldIds.map((shieldId) => shieldId.toString()),
    digest,
    signature,
    screenerSignature: encodeAbiParameters(
      [{ type: "bytes" }, { type: "bytes" }],
      [key.publicKey, signature],
    ),
    precompile: ML_DSA_65_PRECOMPILE,
    input: bytesToHex(ML_DSA_65_SIGNER.encodeInput(publicKey, hexToBytes(signature), message)),
    output: PRECOMPILE_VALID,
  };
};

const TEST_SCREENER_SEED = new Uint8Array(32).fill(0x21);
const LOCAL_CHAIN_ID = 31_337n;
const LOCAL_POOL = "0x5eed0000000000000000000000000000000000b1";

const localBatch = (
  decision: ScreeningDecision,
  shieldIds: ReadonlyArray<bigint>,
): ScreeningBatch => ({ chainId: LOCAL_CHAIN_ID, pool: LOCAL_POOL, decision, shieldIds });

export const SCREENING_BATCH_CASES: ReadonlyArray<ScreeningBatchCase> = [
  {
    name: "the test Screener (seed 0x21) approves shields 1 and 2 on a local chain",
    seed: TEST_SCREENER_SEED,
    batch: localBatch("approve", [1n, 2n]),
  },
  {
    name: "the test Screener (seed 0x21) approves shield 1 on a local chain",
    seed: TEST_SCREENER_SEED,
    batch: localBatch("approve", [1n]),
  },
  {
    name: "the test Screener (seed 0x21) rejects shield 1 on a local chain",
    seed: TEST_SCREENER_SEED,
    batch: localBatch("reject", [1n]),
  },
  {
    name: "the test Screener (seed 0x21) rejects shields 1 and 2 on a local chain",
    seed: TEST_SCREENER_SEED,
    batch: localBatch("reject", [1n, 2n]),
  },
];

export const screeningBatchVectorFile = (
  cases: ReadonlyArray<ScreeningBatchCase>,
): VectorFile<ScreeningBatchVector> => ({
  format: VECTOR_FILE_FORMAT,
  version: VECTOR_FILE_VERSION,
  suite: SCREENING_BATCHES_SUITE,
  description:
    'Screener decisions over batches of Shields. `digest` = keccak256("GhostBags.v1.screen" ‖ keccak256("GhostBags.v1" ‖ chainId ‖ pool) ‖ decision (uint8: 1 = approve, 2 = reject) ‖ keccak256(shieldIds as uint256 words)). The Screener signs `digest` with ML-DSA-65. `keyHash` = keccak256(publicKey) is the value in the pool settings. `screenerSignature` = abi.encode(publicKey, signature) is the `signature` argument of `approve` and `reject`. `input` is the ML-DSA-65 precompile calldata that returns `output`. The seed is a public test seed.',
  vectors: cases.map(screeningBatchVector),
});

export const parseScreeningBatchVectors = (
  json: string,
): Result<ReadonlyArray<ScreeningBatchVector>, VectorFileError> =>
  parseVectorFile(json, SCREENING_BATCHES_SUITE, isScreeningBatchVector).map(
    (file) => file.vectors,
  );
