import {
  airIds,
  proveTransfer as libraryProveTransfer,
  verifyTransfer as libraryVerifyTransfer,
} from "@orbinum/crypto";
import { Result, TaggedError } from "better-result";
import { concatHex, keccak256 } from "viem";
import { randomExactly } from "../bag/bag-seed.ts";
import type { RandomBytes } from "../bag/bag-seed.ts";
import { CryptoNotLoadedError } from "../bag/open-bag.ts";
import { proofChainDomain } from "../digest/result-digest.ts";
import type { DigestFieldError, ProofChain } from "../digest/result-digest.ts";
import { FIELD_MODULUS, isDigest, randomDigest } from "../field/digest.ts";
import { NOTE_TREE_DEPTH } from "../tree/note-tree.ts";
import type { MerklePath } from "../tree/note-tree.ts";
import type { Hex } from "../vectors/file.ts";

export const TRANSFER_AIR_ID = "orbinum/transfer/v1-n2";

export const TRANSFER_NOTES = 2;

export const PROVER_ENTROPY_BYTES = 64;

const U128_LIMIT = 2n ** 128n;

export type PrivateSendMemos = readonly [Uint8Array, Uint8Array];

export type SpentNote = {
  readonly value: bigint;
  readonly blinding: string;
  readonly path: MerklePath;
};

export type NewNote = {
  readonly value: bigint;
  readonly owner: string;
  readonly blinding: string;
};

export type PrivateSendParameters = ProofChain & {
  readonly spendingKey: string;
  readonly inputs: ReadonlyArray<SpentNote>;
  readonly outputs: ReadonlyArray<NewNote>;
  readonly asset: number;
  readonly fee: bigint;
  readonly memos: PrivateSendMemos;
  readonly randomBytes: RandomBytes;
};

export type TransferWitnessInput = {
  readonly value: string;
  readonly sk: string;
  readonly blinding: string;
  readonly path: MerklePath;
};

export type TransferWitnessOutput = {
  readonly value: string;
  readonly owner: string;
  readonly blinding: string;
};

export type TransferWitness = {
  readonly inputs: ReadonlyArray<TransferWitnessInput>;
  readonly outputs: ReadonlyArray<TransferWitnessOutput>;
  readonly asset: number;
  readonly fee: string;
  readonly memoHash: string;
};

export type TransferStatement = {
  readonly air: typeof TRANSFER_AIR_ID;
  readonly roots: ReadonlyArray<string>;
  readonly nullifiers: ReadonlyArray<string>;
  readonly commitments: ReadonlyArray<string>;
  readonly asset: number;
  readonly fee: string;
  readonly memoHash: string;
};

export type TransferProof = {
  readonly proof: Uint8Array;
  readonly proofHash: Hex;
  readonly statement: TransferStatement;
};

export class InvalidPrivateSendError extends TaggedError("InvalidPrivateSendError")<{
  field: string;
  message: string;
}> {}

export class ValueNotConservedError extends TaggedError("ValueNotConservedError")<{
  inputTotal: bigint;
  outputTotal: bigint;
  fee: bigint;
  message: string;
}> {}

export class TransferProveError extends TaggedError("TransferProveError")<{
  message: string;
  cause: unknown;
}> {}

export type InvalidTransferProofReason = "statement" | "proof";

export class InvalidTransferProofError extends TaggedError("InvalidTransferProofError")<{
  reason: InvalidTransferProofReason;
  message: string;
  cause?: unknown;
}> {}

export type TransferWitnessError = InvalidPrivateSendError | ValueNotConservedError;

export type ProveTransferError = TransferProveError | CryptoNotLoadedError;

export type ProvePrivateSendError = TransferWitnessError | ProveTransferError;

export type VerifyTransferError = InvalidTransferProofError | CryptoNotLoadedError;

export type VerifyPrivateSendError = VerifyTransferError | DigestFieldError;

const invalid = (field: string, expected: string): InvalidPrivateSendError =>
  new InvalidPrivateSendError({
    field,
    message: `The "${field}" field of the private send must be ${expected}.`,
  });

export const privateSendMemoHash = (
  parameters: ProofChain & { readonly memos: PrivateSendMemos },
): Result<Hex, DigestFieldError> =>
  proofChainDomain(parameters).map((domain) =>
    keccak256(concatHex([domain, keccak256(parameters.memos[0]), keccak256(parameters.memos[1])])),
  );

const checkCount = <T>(
  field: string,
  items: ReadonlyArray<T>,
): Result<ReadonlyArray<T>, InvalidPrivateSendError> =>
  items.length >= 1 && items.length <= TRANSFER_NOTES
    ? Result.ok(items)
    : Result.err(invalid(field, `a list of 1 or ${TRANSFER_NOTES} notes, not ${items.length}`));

const checkValue = (field: string, value: bigint): Result<bigint, InvalidPrivateSendError> =>
  value >= 0n && value < U128_LIMIT
    ? Result.ok(value)
    : Result.err(invalid(field, "an amount from 0 to 2^128 - 1 base units"));

const checkDigestField = (field: string, value: string): Result<string, InvalidPrivateSendError> =>
  isDigest(value) ? Result.ok(value) : Result.err(invalid(field, "a canonical 48-byte digest"));

const checkAsset = (asset: number): Result<number, InvalidPrivateSendError> =>
  Number.isInteger(asset) && asset >= 0 && asset < FIELD_MODULUS
    ? Result.ok(asset)
    : Result.err(invalid("asset", `a whole number from 0 to ${FIELD_MODULUS - 1}`));

const checkPath = (field: string, path: MerklePath): Result<MerklePath, InvalidPrivateSendError> =>
  path.length === NOTE_TREE_DEPTH && path.every((step) => isDigest(step.sibling))
    ? Result.ok(path)
    : Result.err(invalid(field, `a Merkle path of ${NOTE_TREE_DEPTH} steps with digest siblings`));

const checkInput = (
  sk: string,
  note: SpentNote,
  at: number,
): Result<TransferWitnessInput, InvalidPrivateSendError> =>
  Result.gen(function* () {
    const value = yield* checkValue(`inputs[${at}].value`, note.value);
    const blinding = yield* checkDigestField(`inputs[${at}].blinding`, note.blinding);
    const path = yield* checkPath(`inputs[${at}].path`, note.path);
    return Result.ok({ value: value.toString(), sk, blinding, path });
  });

const checkOutput = (
  note: NewNote,
  at: number,
): Result<TransferWitnessOutput, InvalidPrivateSendError> =>
  Result.gen(function* () {
    const value = yield* checkValue(`outputs[${at}].value`, note.value);
    const owner = yield* checkDigestField(`outputs[${at}].owner`, note.owner);
    const blinding = yield* checkDigestField(`outputs[${at}].blinding`, note.blinding);
    return Result.ok({ value: value.toString(), owner, blinding });
  });

const total = (notes: ReadonlyArray<{ readonly value: bigint }>): bigint =>
  notes.reduce((sum, note) => sum + note.value, 0n);

const checkConservation = (
  parameters: PrivateSendParameters,
): Result<bigint, ValueNotConservedError> => {
  const inputTotal = total(parameters.inputs);
  const outputTotal = total(parameters.outputs);
  return inputTotal === outputTotal + parameters.fee
    ? Result.ok(parameters.fee)
    : Result.err(
        new ValueNotConservedError({
          inputTotal,
          outputTotal,
          fee: parameters.fee,
          message: `The inputs hold ${inputTotal}, but the outputs and the fee are ${outputTotal + parameters.fee}. A private send must spend exactly the outputs and the fee.`,
        }),
      );
};

const dummyInput = (path: MerklePath, randomBytes: RandomBytes): TransferWitnessInput => ({
  value: "0",
  sk: randomDigest(randomBytes),
  blinding: randomDigest(randomBytes),
  path,
});

const dummyOutput = (randomBytes: RandomBytes): TransferWitnessOutput => ({
  value: "0",
  owner: randomDigest(randomBytes),
  blinding: randomDigest(randomBytes),
});

const padInputs = (
  inputs: ReadonlyArray<TransferWitnessInput>,
  randomBytes: RandomBytes,
): ReadonlyArray<TransferWitnessInput> =>
  inputs.length < TRANSFER_NOTES && inputs[0] !== undefined
    ? [...inputs, dummyInput(inputs[0].path, randomBytes)]
    : inputs;

const padOutputs = (
  outputs: ReadonlyArray<TransferWitnessOutput>,
  randomBytes: RandomBytes,
): ReadonlyArray<TransferWitnessOutput> =>
  outputs.length < TRANSFER_NOTES ? [...outputs, dummyOutput(randomBytes)] : outputs;

const checkFee = (fee: bigint): Result<bigint, InvalidPrivateSendError> =>
  fee >= 0n && fee < U128_LIMIT
    ? Result.ok(fee)
    : Result.err(invalid("fee", "a Network fee from 0 to 2^128 - 1 base units"));

export const transferWitness = (
  parameters: PrivateSendParameters,
): Result<TransferWitness, TransferWitnessError> =>
  Result.gen(function* () {
    const sk = yield* checkDigestField("spendingKey", parameters.spendingKey);
    yield* checkCount("inputs", parameters.inputs);
    yield* checkCount("outputs", parameters.outputs);
    const asset = yield* checkAsset(parameters.asset);
    const fee = yield* checkFee(parameters.fee);
    const inputs = yield* Result.all(parameters.inputs.map((note, at) => checkInput(sk, note, at)));
    const outputs = yield* Result.all(parameters.outputs.map(checkOutput));
    yield* checkConservation(parameters);
    const memoHash = yield* privateSendMemoHash(parameters).mapError((error) =>
      invalid(error.field, "a valid value for the proof chain domain"),
    );
    return Result.ok({
      inputs: padInputs(inputs, parameters.randomBytes),
      outputs: padOutputs(outputs, parameters.randomBytes),
      asset,
      fee: fee.toString(),
      memoHash: memoHash.slice(2),
    });
  });

const notLoaded = (cause: unknown): CryptoNotLoadedError =>
  new CryptoNotLoadedError({
    message:
      "The @orbinum/crypto WASM module is not loaded, so the transfer proof cannot be made or checked. Load the module first, then try again.",
    cause,
  });

const checkLoaded = (): Result<string, CryptoNotLoadedError> =>
  Result.try({ try: () => airIds(), catch: notLoaded });

const isDigestList = (value: unknown): value is ReadonlyArray<string> =>
  Array.isArray(value) && value.length === TRANSFER_NOTES && value.every(isDigest);

export const isTransferStatement = (value: unknown): value is TransferStatement =>
  typeof value === "object" &&
  value !== null &&
  "air" in value &&
  value.air === TRANSFER_AIR_ID &&
  "roots" in value &&
  isDigestList(value.roots) &&
  "nullifiers" in value &&
  isDigestList(value.nullifiers) &&
  "commitments" in value &&
  isDigestList(value.commitments) &&
  "asset" in value &&
  typeof value.asset === "number" &&
  "fee" in value &&
  typeof value.fee === "string" &&
  /^(?:0|[1-9][0-9]*)$/.test(value.fee) &&
  "memoHash" in value &&
  typeof value.memoHash === "string" &&
  /^[0-9a-f]{64}$/.test(value.memoHash);

type ParsedJson = { readonly value: unknown };

const badStatement = (cause?: unknown): InvalidTransferProofError =>
  new InvalidTransferProofError({
    reason: "statement",
    message: `The statement is not a ${TRANSFER_AIR_ID} transfer statement of @orbinum/crypto 0.3.1.`,
    cause,
  });

export const parseTransferStatement = (
  json: string,
): Result<TransferStatement, InvalidTransferProofError> =>
  Result.try({
    try: (): ParsedJson => ({ value: JSON.parse(json) }),
    catch: badStatement,
  }).andThen(({ value }) =>
    isTransferStatement(value) ? Result.ok(value) : Result.err(badStatement()),
  );

type LibraryProof = { readonly proof: Uint8Array; readonly statement: string };

const runProver = (
  witness: TransferWitness,
  entropy: Uint8Array,
): Result<LibraryProof, TransferProveError> =>
  Result.try({
    try: (): LibraryProof => {
      const proved = libraryProveTransfer(JSON.stringify(witness), entropy);
      const copy = { proof: Uint8Array.from(proved.proof), statement: proved.statement };
      proved.free();
      return copy;
    },
    catch: (cause) =>
      new TransferProveError({
        message:
          "@orbinum/crypto refused the transfer witness, for example because it spends the same note twice or a path does not match. Check the notes, then try again.",
        cause,
      }),
  });

const toTransferProof = (proved: LibraryProof): Result<TransferProof, TransferProveError> =>
  parseTransferStatement(proved.statement)
    .map((statement) => ({
      proof: proved.proof,
      proofHash: keccak256(proved.proof),
      statement,
    }))
    .mapError(
      (cause) =>
        new TransferProveError({
          message: "@orbinum/crypto gave a transfer statement of an unknown shape.",
          cause,
        }),
    );

export const proveTransfer = (
  witness: TransferWitness,
  entropy: Uint8Array,
): Result<TransferProof, ProveTransferError> =>
  checkLoaded()
    .andThen(() => runProver(witness, entropy))
    .andThen(toTransferProof);

export const proverEntropy = (randomBytes: RandomBytes): Uint8Array =>
  randomExactly(randomBytes, PROVER_ENTROPY_BYTES, "the prover entropy");

export const provePrivateSend = (
  parameters: PrivateSendParameters,
): Result<TransferProof, ProvePrivateSendError> =>
  transferWitness(parameters).andThen((witness) =>
    proveTransfer(witness, proverEntropy(parameters.randomBytes)),
  );

export const verifyTransferProof = (
  statement: TransferStatement,
  proof: Uint8Array,
): Result<TransferStatement, VerifyTransferError> =>
  checkLoaded().andThen(() =>
    Result.try({
      try: () => {
        libraryVerifyTransfer(JSON.stringify(statement), proof);
        return statement;
      },
      catch: (cause) =>
        new InvalidTransferProofError({
          reason: "proof",
          message: "The transfer proof does not verify for this statement.",
          cause,
        }),
    }),
  );

export type VerifyPrivateSendParameters = ProofChain & {
  readonly memos: PrivateSendMemos;
  readonly statement: TransferStatement;
  readonly proof: Uint8Array;
};

export const verifyPrivateSend = (
  parameters: VerifyPrivateSendParameters,
): Result<TransferStatement, VerifyPrivateSendError> =>
  privateSendMemoHash(parameters).andThen((memoHash) =>
    verifyTransferProof({ ...parameters.statement, memoHash: memoHash.slice(2) }, parameters.proof),
  );
