import { Result, TaggedError } from "better-result";
import { isAddress, keccak256, stringToHex } from "viem";
import type { Hex } from "../vectors/file.ts";

export const PROOF_CHAIN_TAG = "GhostBags.v1";

const UINT256_MAX = 2n ** 256n - 1n;

export type ProofChain = {
  readonly chainId: bigint;
  readonly pool: Hex;
};

export class DigestFieldError extends TaggedError("DigestFieldError")<{
  field: string;
  message: string;
  cause?: unknown;
}> {}

export const fieldError = (field: string, expected: string, cause?: unknown): DigestFieldError =>
  new DigestFieldError({
    field,
    message: `The "${field}" field must be ${expected}.`,
    cause,
  });

export const hexBody = (hex: Hex): string => hex.slice(2);

export const packUint256 = (field: string, value: bigint): Result<string, DigestFieldError> =>
  value >= 0n && value <= UINT256_MAX
    ? Result.ok(value.toString(16).padStart(64, "0"))
    : Result.err(fieldError(field, "an integer from 0 to 2^256 - 1"));

export const packAddress = (field: string, value: Hex): Result<string, DigestFieldError> =>
  isAddress(value, { strict: true })
    ? Result.ok(hexBody(value).toLowerCase())
    : Result.err(fieldError(field, "a 20-byte address (lowercase or EIP-55 checksum)"));

const packContract = (
  field: string,
  chainId: bigint,
  contract: Hex,
): Result<string, DigestFieldError> =>
  packUint256("chainId", chainId).andThen((chain) =>
    packAddress(field, contract).map(
      (address) => `${hexBody(stringToHex(PROOF_CHAIN_TAG))}${chain}${address}`,
    ),
  );

export const contractDomain = (
  field: string,
  chainId: bigint,
  contract: Hex,
): Result<string, DigestFieldError> =>
  packContract(field, chainId, contract).map((packed) => hexBody(keccak256(`0x${packed}`)));

const packChain = (chain: ProofChain): Result<string, DigestFieldError> =>
  packContract("pool", chain.chainId, chain.pool);

export const encodeProofChainDomain = (chain: ProofChain): Result<Hex, DigestFieldError> =>
  packChain(chain).map((packed): Hex => `0x${packed}`);

export const proofChainDomain = (chain: ProofChain): Result<Hex, DigestFieldError> =>
  encodeProofChainDomain(chain).map((encoded) => keccak256(encoded));

export const RESULT_KINDS = ["transact", "commitShields"] as const;

export type ResultKind = (typeof RESULT_KINDS)[number];

export const ROOT_BYTES = 48;

export type SignedResultFields = ProofChain & {
  readonly kind: ResultKind;
  readonly proofHash: Hex;
  readonly publicData: Hex;
  readonly oldRoot: Hex;
  readonly newRoot: Hex;
  readonly nonce: bigint;
};

const BYTES_PATTERN = /^0x(?:[0-9a-fA-F]{2})*$/;

const isBytes = (value: string): value is Hex => BYTES_PATTERN.test(value);

const lowercase = (value: Hex): Hex => `0x${hexBody(value).toLowerCase()}`;

export const packBytes = (field: string, value: Hex): Result<Hex, DigestFieldError> =>
  isBytes(value)
    ? Result.ok(lowercase(value))
    : Result.err(fieldError(field, "bytes as 0x and then hex, 2 digits for each byte"));

const packFixedBytes = (
  field: string,
  value: Hex,
  length: number,
): Result<string, DigestFieldError> =>
  isBytes(value) && hexBody(value).length === length * 2
    ? Result.ok(hexBody(value).toLowerCase())
    : Result.err(fieldError(field, `exactly ${length} bytes as 0x and then hex`));

export const RESULT_KIND_CODE: Readonly<Record<ResultKind, number>> = {
  transact: 0,
  commitShields: 1,
};

const codeByte = (code: number): string => code.toString(16).padStart(2, "0");

const kindByte = (kind: ResultKind): Result<string, DigestFieldError> => {
  switch (kind) {
    case "transact":
    case "commitShields":
      return Result.ok(codeByte(RESULT_KIND_CODE[kind]));
    default: {
      const unknown: never = kind;
      return Result.err(
        fieldError("kind", `"transact" or "commitShields", not "${String(unknown)}"`),
      );
    }
  }
};

const packPublicDataHash = (publicData: Hex): Result<string, DigestFieldError> =>
  packBytes("publicData", publicData).map((bytes) => hexBody(keccak256(bytes)));

export const encodeResultDigest = (fields: SignedResultFields): Result<Hex, DigestFieldError> =>
  Result.gen(function* () {
    const chain = yield* packChain(fields);
    const kind = yield* kindByte(fields.kind);
    const proofHash = yield* packFixedBytes("proofHash", fields.proofHash, 32);
    const publicDataHash = yield* packPublicDataHash(fields.publicData);
    const oldRoot = yield* packFixedBytes("oldRoot", fields.oldRoot, ROOT_BYTES);
    const newRoot = yield* packFixedBytes("newRoot", fields.newRoot, ROOT_BYTES);
    const nonce = yield* packUint256("nonce", fields.nonce);
    const encoded: Hex = `0x${chain}${kind}${proofHash}${publicDataHash}${oldRoot}${newRoot}${nonce}`;
    return Result.ok(encoded);
  });

export const resultDigest = (fields: SignedResultFields): Result<Hex, DigestFieldError> =>
  encodeResultDigest(fields).map((encoded) => keccak256(encoded));
