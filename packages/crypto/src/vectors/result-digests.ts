import { panic, Result } from "better-result";
import { keccak256 } from "viem";
import {
  encodeResultDigest,
  proofChainDomain,
  RESULT_KINDS,
  ROOT_BYTES,
} from "../digest/result-digest.ts";
import type { ResultKind, SignedResultFields } from "../digest/result-digest.ts";
import { isHex, parseVectorFile, VECTOR_FILE_FORMAT, VECTOR_FILE_VERSION } from "./file.ts";
import type { Hex, VectorFile, VectorFileError } from "./file.ts";

export const RESULT_DIGESTS_SUITE = "result-digests";

export type ResultDigestVector = {
  readonly name: string;
  readonly chainId: string;
  readonly pool: Hex;
  readonly kind: ResultKind;
  readonly proofHash: Hex;
  readonly publicData: Hex;
  readonly oldRoot: Hex;
  readonly newRoot: Hex;
  readonly nonce: string;
  readonly domain: Hex;
  readonly publicDataHash: Hex;
  readonly encoded: Hex;
  readonly digest: Hex;
};

export type ResultDigestCase = SignedResultFields & { readonly name: string };

const isDecimal = (value: unknown): value is string =>
  typeof value === "string" && /^(?:0|[1-9][0-9]*)$/.test(value);

const isKind = (value: unknown): value is ResultKind => RESULT_KINDS.some((kind) => kind === value);

const isSizedHex = (value: unknown, bytes: number): value is Hex =>
  isHex(value) && value.length === 2 + bytes * 2;

export const isResultDigestVector = (item: unknown): item is ResultDigestVector =>
  typeof item === "object" &&
  item !== null &&
  "name" in item &&
  typeof item.name === "string" &&
  "chainId" in item &&
  isDecimal(item.chainId) &&
  "pool" in item &&
  isSizedHex(item.pool, 20) &&
  "kind" in item &&
  isKind(item.kind) &&
  "proofHash" in item &&
  isSizedHex(item.proofHash, 32) &&
  "publicData" in item &&
  isHex(item.publicData) &&
  "oldRoot" in item &&
  isSizedHex(item.oldRoot, ROOT_BYTES) &&
  "newRoot" in item &&
  isSizedHex(item.newRoot, ROOT_BYTES) &&
  "nonce" in item &&
  isDecimal(item.nonce) &&
  "domain" in item &&
  isSizedHex(item.domain, 32) &&
  "publicDataHash" in item &&
  isSizedHex(item.publicDataHash, 32) &&
  "encoded" in item &&
  isHex(item.encoded) &&
  "digest" in item &&
  isSizedHex(item.digest, 32);

export const resultDigestVector = (testCase: ResultDigestCase): ResultDigestVector =>
  Result.gen(function* () {
    const domain = yield* proofChainDomain(testCase);
    const encoded = yield* encodeResultDigest(testCase);
    return Result.ok({
      name: testCase.name,
      chainId: testCase.chainId.toString(),
      pool: testCase.pool,
      kind: testCase.kind,
      proofHash: testCase.proofHash,
      publicData: testCase.publicData,
      oldRoot: testCase.oldRoot,
      newRoot: testCase.newRoot,
      nonce: testCase.nonce.toString(),
      domain,
      publicDataHash: keccak256(testCase.publicData),
      encoded,
      digest: keccak256(encoded),
    });
  }).match({
    ok: (vector) => vector,
    err: (error) =>
      panic(`The "${testCase.name}" test vector case has a bad field. ${error.message}`, error),
  });

const TESTNET_POOL = "0x5eed00000000000000000000000000000000900d";
const MAINNET_POOL = "0x000000000000000000000000000000000000beef";
const ZERO_ROOT: Hex = `0x${"00".repeat(ROOT_BYTES)}`;
const UINT256_MAX = 2n ** 256n - 1n;

const bytes = (byte: string, length: number): Hex => `0x${byte.repeat(length)}`;

export const RESULT_DIGEST_CASES: ReadonlyArray<ResultDigestCase> = [
  {
    name: "a transact result on X Layer testnet",
    chainId: 1952n,
    pool: TESTNET_POOL,
    kind: "transact",
    proofHash: bytes("11", 32),
    publicData: "0x0102030405060708090a0b0c0d0e0f10",
    oldRoot: bytes("22", ROOT_BYTES),
    newRoot: bytes("33", ROOT_BYTES),
    nonce: 1n,
  },
  {
    name: "a commitShields result with the same fields as the transact result",
    chainId: 1952n,
    pool: TESTNET_POOL,
    kind: "commitShields",
    proofHash: bytes("11", 32),
    publicData: "0x0102030405060708090a0b0c0d0e0f10",
    oldRoot: bytes("22", ROOT_BYTES),
    newRoot: bytes("33", ROOT_BYTES),
    nonce: 1n,
  },
  {
    name: "a commitShields result on the first root with empty public data",
    chainId: 1952n,
    pool: TESTNET_POOL,
    kind: "commitShields",
    proofHash: bytes("00", 32),
    publicData: "0x",
    oldRoot: ZERO_ROOT,
    newRoot: bytes("44", ROOT_BYTES),
    nonce: 0n,
  },
  {
    name: "a transact result on X Layer mainnet",
    chainId: 196n,
    pool: MAINNET_POOL,
    kind: "transact",
    proofHash: bytes("ab", 32),
    publicData: bytes("cd", 200),
    oldRoot: bytes("55", ROOT_BYTES),
    newRoot: bytes("66", ROOT_BYTES),
    nonce: 42n,
  },
  {
    name: "a transact result with the largest chain id and nonce",
    chainId: UINT256_MAX,
    pool: bytes("ff", 20),
    kind: "transact",
    proofHash: bytes("ff", 32),
    publicData: "0xff",
    oldRoot: bytes("ff", ROOT_BYTES),
    newRoot: bytes("fe", ROOT_BYTES),
    nonce: UINT256_MAX,
  },
];

export const resultDigestVectorFile = (
  cases: ReadonlyArray<ResultDigestCase>,
): VectorFile<ResultDigestVector> => ({
  format: VECTOR_FILE_FORMAT,
  version: VECTOR_FILE_VERSION,
  suite: RESULT_DIGESTS_SUITE,
  description:
    'Signed result digests and proof chain domains. `domain` = keccak256("GhostBags.v1" ‖ chainId ‖ pool). `encoded` is the packed digest input and `digest` = keccak256(encoded). The Committee signs `digest` and the Pool recomputes it.',
  vectors: cases.map(resultDigestVector),
});

export const parseResultDigestVectors = (
  json: string,
): Result<ReadonlyArray<ResultDigestVector>, VectorFileError> =>
  parseVectorFile(json, RESULT_DIGESTS_SUITE, isResultDigestVector).map((file) => file.vectors);
