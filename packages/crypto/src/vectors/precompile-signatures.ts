import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { slh_dsa_sha2_128s } from "@noble/post-quantum/slh-dsa.js";
import { panic, Result } from "better-result";
import { isHex, parseVectorFile, VECTOR_FILE_FORMAT, VECTOR_FILE_VERSION } from "./file.ts";
import type { Hex, VectorFile, VectorFileError } from "./file.ts";

export const PRECOMPILE_SIGNATURES_SUITE = "precompile-signatures";

export const ML_DSA_65_PRECOMPILE = "0x786c617965720000000000000000000000000100";
export const SLH_DSA_PRECOMPILE = "0x786c617965720000000000000000000000000101";
export const PRECOMPILE_VALID =
  "0x0000000000000000000000000000000000000000000000000000000000000001";

export type PrecompileScheme = "ml-dsa-65" | "slh-dsa-sha2-128s";

type SignatureFields = {
  readonly name: string;
  readonly seed: Hex;
  readonly publicKey: Hex;
  readonly message: Hex;
  readonly signature: Hex;
  readonly input: Hex;
  readonly output: typeof PRECOMPILE_VALID;
};

export type PrecompileSignatureVector =
  | (SignatureFields & {
      readonly scheme: "ml-dsa-65";
      readonly precompile: typeof ML_DSA_65_PRECOMPILE;
    })
  | (SignatureFields & {
      readonly scheme: "slh-dsa-sha2-128s";
      readonly precompile: typeof SLH_DSA_PRECOMPILE;
    });

export type PrecompileSignatureCase = {
  readonly name: string;
  readonly scheme: PrecompileScheme;
  readonly seed: Uint8Array;
  readonly message: Uint8Array;
};

const hasSchemeAddress = (scheme: unknown, precompile: unknown): boolean =>
  (scheme === "ml-dsa-65" && precompile === ML_DSA_65_PRECOMPILE) ||
  (scheme === "slh-dsa-sha2-128s" && precompile === SLH_DSA_PRECOMPILE);

export const isPrecompileSignatureVector = (item: unknown): item is PrecompileSignatureVector =>
  typeof item === "object" &&
  item !== null &&
  "name" in item &&
  typeof item.name === "string" &&
  "scheme" in item &&
  "precompile" in item &&
  hasSchemeAddress(item.scheme, item.precompile) &&
  "output" in item &&
  item.output === PRECOMPILE_VALID &&
  "seed" in item &&
  isHex(item.seed) &&
  "publicKey" in item &&
  isHex(item.publicKey) &&
  "message" in item &&
  isHex(item.message) &&
  "signature" in item &&
  isHex(item.signature) &&
  "input" in item &&
  isHex(item.input);

const toHex = (bytes: Uint8Array): Hex =>
  `0x${Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")}`;

const concat = (...parts: ReadonlyArray<Uint8Array>): Uint8Array =>
  new Uint8Array(parts.flatMap((part) => [...part]));

type KeyPair = { readonly publicKey: Uint8Array; readonly secretKey: Uint8Array };

type Signer = {
  readonly keygen: (seed: Uint8Array) => KeyPair;
  readonly sign: (message: Uint8Array, secretKey: Uint8Array) => Uint8Array;
  readonly encodeInput: (
    publicKey: Uint8Array,
    signature: Uint8Array,
    message: Uint8Array,
  ) => Uint8Array;
};

const ML_DSA_65_SIGNER: Signer = {
  keygen: (seed) => ml_dsa65.keygen(seed),
  sign: (message, secretKey) => ml_dsa65.sign(message, secretKey, { extraEntropy: false }),
  encodeInput: (publicKey, signature, message) => concat(publicKey, signature, message),
};

const SLH_DSA_SIGNER: Signer = {
  keygen: (seed) => slh_dsa_sha2_128s.keygen(seed),
  sign: (message, secretKey) => slh_dsa_sha2_128s.sign(message, secretKey, { extraEntropy: false }),
  encodeInput: (publicKey, signature, message) => concat(publicKey, message, signature),
};

const signedFields = (
  testCase: PrecompileSignatureCase,
  signer: Signer,
): Omit<SignatureFields, "name"> =>
  Result.try(() => {
    const { publicKey, secretKey } = signer.keygen(testCase.seed);
    const signature = signer.sign(testCase.message, secretKey);
    const input = signer.encodeInput(publicKey, signature, testCase.message);
    return {
      seed: toHex(testCase.seed),
      publicKey: toHex(publicKey),
      message: toHex(testCase.message),
      signature: toHex(signature),
      input: toHex(input),
      output: PRECOMPILE_VALID,
    } as const;
  }).match({
    ok: (fields) => fields,
    err: (error) =>
      panic(
        `The "${testCase.name}" test vector case cannot be signed. Its seed or message has the wrong length for ${testCase.scheme}.`,
        error.cause,
      ),
  });

export const precompileSignatureVector = (
  testCase: PrecompileSignatureCase,
): PrecompileSignatureVector => {
  switch (testCase.scheme) {
    case "ml-dsa-65":
      return {
        name: testCase.name,
        scheme: "ml-dsa-65",
        precompile: ML_DSA_65_PRECOMPILE,
        ...signedFields(testCase, ML_DSA_65_SIGNER),
      };
    case "slh-dsa-sha2-128s":
      return {
        name: testCase.name,
        scheme: "slh-dsa-sha2-128s",
        precompile: SLH_DSA_PRECOMPILE,
        ...signedFields(testCase, SLH_DSA_SIGNER),
      };
    default: {
      const unreachable: never = testCase.scheme;
      return unreachable;
    }
  }
};

const MESSAGE = new TextEncoder().encode("GhostBags.v1 precompile vector 1");

export const PRECOMPILE_SIGNATURE_CASES: ReadonlyArray<PrecompileSignatureCase> = [
  {
    name: "ml-dsa-65 key from seed 0x01 signs a 32-byte message",
    scheme: "ml-dsa-65",
    seed: new Uint8Array(32).fill(0x01),
    message: MESSAGE,
  },
  {
    name: "slh-dsa-sha2-128s key from seed 0x02 signs a 32-byte message",
    scheme: "slh-dsa-sha2-128s",
    seed: new Uint8Array(48).fill(0x02),
    message: MESSAGE,
  },
];

export const precompileSignatureVectorFile = (
  cases: ReadonlyArray<PrecompileSignatureCase>,
): VectorFile<PrecompileSignatureVector> => ({
  format: VECTOR_FILE_FORMAT,
  version: VECTOR_FILE_VERSION,
  suite: PRECOMPILE_SIGNATURES_SUITE,
  description:
    "Signatures that the X Layer ML-DSA-65 and SLH-DSA-SHA2-128s precompiles accept. `input` is the precompile calldata and `output` is its 32-byte result. The local precompile stub accepts only these inputs.",
  vectors: cases.map(precompileSignatureVector),
});

export const parsePrecompileSignatureVectors = (
  json: string,
): Result<ReadonlyArray<PrecompileSignatureVector>, VectorFileError> =>
  parseVectorFile(json, PRECOMPILE_SIGNATURES_SUITE, isPrecompileSignatureVector).map(
    (file) => file.vectors,
  );
