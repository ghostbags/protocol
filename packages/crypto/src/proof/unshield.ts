import {
  airIds,
  proveUnshield as libraryProveUnshield,
  verifyUnshield as libraryVerifyUnshield,
} from "@orbinum/crypto";
import { Result, TaggedError } from "better-result";
import { isAddress, keccak256, stringToHex } from "viem";
import type { RandomBytes } from "../bag/bag-seed.ts";
import { CryptoNotLoadedError } from "../bag/open-bag.ts";
import { packUint16 } from "../digest/app-registration.ts";
import { hexBody, packAddress, packUint256, proofChainDomain } from "../digest/result-digest.ts";
import type { DigestFieldError, ProofChain } from "../digest/result-digest.ts";
import { FIELD_MODULUS, isDigest, randomDigest } from "../field/digest.ts";
import { NOTE_TREE_DEPTH } from "../tree/note-tree.ts";
import type { MerklePath } from "../tree/note-tree.ts";
import type { Hex } from "../vectors/file.ts";
import { proverEntropy } from "./transfer.ts";
import type { SpentNote } from "./transfer.ts";

export const UNSHIELD_AIR_ID = "orbinum/unshield/v1";

export const UNSHIELD_TAG = "GhostBags.v1.unshield";

const U128_LIMIT = 2n ** 128n;

export type UnshieldBinding = ProofChain & {
  readonly appId: bigint;
  readonly maxAppFeeBps: number;
  readonly token: Hex;
  readonly changeMemo: Uint8Array;
};

export type ChangeNote = {
  readonly owner: string;
  readonly blinding: string;
};

export type UnshieldParameters = UnshieldBinding & {
  readonly spendingKey: string;
  readonly note: SpentNote;
  readonly asset: number;
  readonly amount: bigint;
  readonly fee: bigint;
  readonly recipient: string;
  readonly change: ChangeNote | undefined;
  readonly randomBytes: RandomBytes;
};

export type UnshieldWitness = {
  readonly sk: string;
  readonly noteValue: string;
  readonly asset: number;
  readonly blinding: string;
  readonly path: MerklePath;
  readonly amount: string;
  readonly fee: string;
  readonly changeValue: string;
  readonly changeOwner: string;
  readonly changeBlinding: string;
  readonly recipient: string;
  readonly memoHash: string;
};

export type UnshieldStatement = {
  readonly air: typeof UNSHIELD_AIR_ID;
  readonly root: string;
  readonly nullifier: string;
  readonly amount: string;
  readonly fee: string;
  readonly asset: number;
  readonly changeCommitment: string | null;
  readonly recipient: string;
  readonly memoHash: string;
  readonly call: null;
};

export type UnshieldProof = {
  readonly proof: Uint8Array;
  readonly proofHash: Hex;
  readonly statement: UnshieldStatement;
};

export class InvalidUnshieldError extends TaggedError("InvalidUnshieldError")<{
  field: string;
  message: string;
}> {}

export class NoteTooSmallError extends TaggedError("NoteTooSmallError")<{
  noteValue: bigint;
  amount: bigint;
  fee: bigint;
  message: string;
}> {}

export class UnshieldProveError extends TaggedError("UnshieldProveError")<{
  message: string;
  cause: unknown;
}> {}

export type InvalidUnshieldProofReason = "statement" | "proof";

export class InvalidUnshieldProofError extends TaggedError("InvalidUnshieldProofError")<{
  reason: InvalidUnshieldProofReason;
  message: string;
  cause?: unknown;
}> {}

export type UnshieldWitnessError = InvalidUnshieldError | NoteTooSmallError;

export type ProveUnshieldWitnessError = UnshieldProveError | CryptoNotLoadedError;

export type ProveUnshieldError = UnshieldWitnessError | ProveUnshieldWitnessError;

export type VerifyUnshieldProofError = InvalidUnshieldProofError | CryptoNotLoadedError;

export type VerifyUnshieldError = VerifyUnshieldProofError | DigestFieldError;

const invalid = (field: string, expected: string): InvalidUnshieldError =>
  new InvalidUnshieldError({
    field,
    message: `The "${field}" field of the unshield must be ${expected}.`,
  });

export const unshieldMemoHash = (binding: UnshieldBinding): Result<Hex, DigestFieldError> =>
  Result.gen(function* () {
    const domain = yield* proofChainDomain(binding);
    const appId = yield* packUint256("appId", binding.appId);
    const maxAppFeeBps = yield* packUint16("maxAppFeeBps", binding.maxAppFeeBps);
    const token = yield* packAddress("token", binding.token);
    const changeMemoHash = hexBody(keccak256(binding.changeMemo));
    const packed: Hex = `${stringToHex(UNSHIELD_TAG)}${hexBody(domain)}${appId}${maxAppFeeBps}${token}${changeMemoHash}`;
    return Result.ok(keccak256(packed));
  });

export const recipientWord = (recipient: string): Result<string, InvalidUnshieldError> =>
  isAddress(recipient, { strict: false })
    ? Result.ok(recipient.slice(2).toLowerCase().padStart(64, "0"))
    : Result.err(invalid("recipient", "a 20-byte EVM address"));

const checkValue = (field: string, value: bigint): Result<bigint, InvalidUnshieldError> =>
  value >= 0n && value < U128_LIMIT
    ? Result.ok(value)
    : Result.err(invalid(field, "an amount from 0 to 2^128 - 1 base units"));

const checkDigestField = (field: string, value: string): Result<string, InvalidUnshieldError> =>
  isDigest(value) ? Result.ok(value) : Result.err(invalid(field, "a canonical 48-byte digest"));

const checkAsset = (asset: number): Result<number, InvalidUnshieldError> =>
  Number.isInteger(asset) && asset >= 0 && asset < FIELD_MODULUS
    ? Result.ok(asset)
    : Result.err(invalid("asset", `a whole number from 0 to ${FIELD_MODULUS - 1}`));

const checkPath = (path: MerklePath): Result<MerklePath, InvalidUnshieldError> =>
  path.length === NOTE_TREE_DEPTH && path.every((step) => isDigest(step.sibling))
    ? Result.ok(path)
    : Result.err(
        invalid("note.path", `a Merkle path of ${NOTE_TREE_DEPTH} steps with digest siblings`),
      );

const changeValueOf = (parameters: UnshieldParameters): Result<bigint, NoteTooSmallError> => {
  const changeValue = parameters.note.value - parameters.amount - parameters.fee;
  return changeValue >= 0n
    ? Result.ok(changeValue)
    : Result.err(
        new NoteTooSmallError({
          noteValue: parameters.note.value,
          amount: parameters.amount,
          fee: parameters.fee,
          message: `The note holds ${parameters.note.value}, but the amount and the Network fee are ${parameters.amount + parameters.fee}. Pick a larger note or merge notes first.`,
        }),
      );
};

type WitnessChange = {
  readonly changeOwner: string;
  readonly changeBlinding: string;
};

const noChange = (parameters: UnshieldParameters): Result<WitnessChange, InvalidUnshieldError> =>
  parameters.changeMemo.length === 0
    ? Result.ok({
        changeOwner: randomDigest(parameters.randomBytes),
        changeBlinding: randomDigest(parameters.randomBytes),
      })
    : Result.err(invalid("changeMemo", "empty when the whole note leaves"));

const someChange = (parameters: UnshieldParameters): Result<WitnessChange, InvalidUnshieldError> =>
  Result.gen(function* () {
    if (parameters.change === undefined) {
      return Result.err(invalid("change", "the owner and blinding of the change note"));
    }
    if (parameters.changeMemo.length === 0) {
      return Result.err(invalid("changeMemo", "the memo of the change note"));
    }
    const changeOwner = yield* checkDigestField("change.owner", parameters.change.owner);
    const changeBlinding = yield* checkDigestField("change.blinding", parameters.change.blinding);
    return Result.ok({ changeOwner, changeBlinding });
  });

const changeOf = (
  parameters: UnshieldParameters,
  changeValue: bigint,
): Result<WitnessChange, InvalidUnshieldError> =>
  changeValue === 0n ? noChange(parameters) : someChange(parameters);

export const unshieldWitness = (
  parameters: UnshieldParameters,
): Result<UnshieldWitness, UnshieldWitnessError> =>
  Result.gen(function* () {
    const sk = yield* checkDigestField("spendingKey", parameters.spendingKey);
    const noteValue = yield* checkValue("note.value", parameters.note.value);
    const blinding = yield* checkDigestField("note.blinding", parameters.note.blinding);
    const path = yield* checkPath(parameters.note.path);
    const asset = yield* checkAsset(parameters.asset);
    const amount = yield* checkValue("amount", parameters.amount);
    const fee = yield* checkValue("fee", parameters.fee);
    const recipient = yield* recipientWord(parameters.recipient);
    const changeValue = yield* changeValueOf(parameters);
    const change = yield* changeOf(parameters, changeValue);
    const memoHash = yield* unshieldMemoHash(parameters).mapError((error) =>
      invalid(error.field, "a valid value for the unshield memo hash"),
    );
    return Result.ok({
      sk,
      noteValue: noteValue.toString(),
      asset,
      blinding,
      path,
      amount: amount.toString(),
      fee: fee.toString(),
      changeValue: changeValue.toString(),
      ...change,
      recipient,
      memoHash: hexBody(memoHash),
    });
  });

const notLoaded = (cause: unknown): CryptoNotLoadedError =>
  new CryptoNotLoadedError({
    message:
      "The @orbinum/crypto WASM module is not loaded, so the unshield proof cannot be made or checked. Load the module first, then try again.",
    cause,
  });

const checkLoaded = (): Result<string, CryptoNotLoadedError> =>
  Result.try({ try: () => airIds(), catch: notLoaded });

const WORD_PATTERN = /^[0-9a-f]{64}$/;

const AMOUNT_PATTERN = /^(?:0|[1-9][0-9]*)$/;

const isAmount = (value: unknown): value is string =>
  typeof value === "string" && AMOUNT_PATTERN.test(value);

const isWord = (value: unknown): value is string =>
  typeof value === "string" && WORD_PATTERN.test(value);

export const isUnshieldStatement = (value: unknown): value is UnshieldStatement =>
  typeof value === "object" &&
  value !== null &&
  "air" in value &&
  value.air === UNSHIELD_AIR_ID &&
  "root" in value &&
  isDigest(value.root) &&
  "nullifier" in value &&
  isDigest(value.nullifier) &&
  "amount" in value &&
  isAmount(value.amount) &&
  "fee" in value &&
  isAmount(value.fee) &&
  "asset" in value &&
  typeof value.asset === "number" &&
  "changeCommitment" in value &&
  (value.changeCommitment === null || isDigest(value.changeCommitment)) &&
  "recipient" in value &&
  isWord(value.recipient) &&
  "memoHash" in value &&
  isWord(value.memoHash) &&
  "call" in value &&
  value.call === null;

type ParsedJson = { readonly value: unknown };

const badStatement = (cause?: unknown): InvalidUnshieldProofError =>
  new InvalidUnshieldProofError({
    reason: "statement",
    message: `The statement is not a ${UNSHIELD_AIR_ID} unshield statement of @orbinum/crypto 0.3.1.`,
    cause,
  });

export const parseUnshieldStatement = (
  json: string,
): Result<UnshieldStatement, InvalidUnshieldProofError> =>
  Result.try({
    try: (): ParsedJson => ({ value: JSON.parse(json) }),
    catch: badStatement,
  }).andThen(({ value }) =>
    isUnshieldStatement(value) ? Result.ok(value) : Result.err(badStatement()),
  );

type LibraryProof = { readonly proof: Uint8Array; readonly statement: string };

const runProver = (
  witness: UnshieldWitness,
  entropy: Uint8Array,
): Result<LibraryProof, UnshieldProveError> =>
  Result.try({
    try: (): LibraryProof => {
      const proved = libraryProveUnshield(JSON.stringify(witness), entropy);
      const copy = { proof: Uint8Array.from(proved.proof), statement: proved.statement };
      proved.free();
      return copy;
    },
    catch: (cause) =>
      new UnshieldProveError({
        message:
          "@orbinum/crypto refused the unshield witness, for example because the path does not match the note. Check the note, then try again.",
        cause,
      }),
  });

const toUnshieldProof = (proved: LibraryProof): Result<UnshieldProof, UnshieldProveError> =>
  parseUnshieldStatement(proved.statement)
    .map((statement) => ({ proof: proved.proof, proofHash: keccak256(proved.proof), statement }))
    .mapError(
      (cause) =>
        new UnshieldProveError({
          message: "@orbinum/crypto gave an unshield statement of an unknown shape.",
          cause,
        }),
    );

export const proveUnshieldWitness = (
  witness: UnshieldWitness,
  entropy: Uint8Array,
): Result<UnshieldProof, ProveUnshieldWitnessError> =>
  checkLoaded()
    .andThen(() => runProver(witness, entropy))
    .andThen(toUnshieldProof);

export const proveUnshield = (
  parameters: UnshieldParameters,
): Result<UnshieldProof, ProveUnshieldError> =>
  unshieldWitness(parameters).andThen((witness) =>
    proveUnshieldWitness(witness, proverEntropy(parameters.randomBytes)),
  );

export const verifyUnshieldProof = (
  statement: UnshieldStatement,
  proof: Uint8Array,
): Result<UnshieldStatement, VerifyUnshieldProofError> =>
  checkLoaded().andThen(() =>
    Result.try({
      try: () => {
        libraryVerifyUnshield(JSON.stringify(statement), proof);
        return statement;
      },
      catch: (cause) =>
        new InvalidUnshieldProofError({
          reason: "proof",
          message: "The unshield proof does not verify for this statement.",
          cause,
        }),
    }),
  );

export type VerifyUnshieldParameters = UnshieldBinding & {
  readonly statement: UnshieldStatement;
  readonly proof: Uint8Array;
};

export const verifyUnshield = (
  parameters: VerifyUnshieldParameters,
): Result<UnshieldStatement, VerifyUnshieldError> =>
  unshieldMemoHash(parameters).andThen((memoHash) =>
    verifyUnshieldProof({ ...parameters.statement, memoHash: hexBody(memoHash) }, parameters.proof),
  );
