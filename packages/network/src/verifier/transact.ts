import {
  appendLeaves,
  encodeTransactData,
  isTransferStatement,
  noteTreeRoot,
  privateSendData,
  privateSendMemoHash,
  verifyPrivateSend,
} from "@ghostbags/crypto";
import type {
  NoteTree,
  PrivateSendData,
  SignedResultFields,
  TransferStatement,
  VerifyPrivateSendError,
  VerifyPrivateSendParameters,
} from "@ghostbags/crypto";
import { memoFormat } from "@orbinum/crypto";
import { Result, TaggedError } from "better-result";
import type { Address, Hex } from "viem";
import { getAddress, hexToBytes, isAddress, isHex, keccak256 } from "viem";
import { ChainReadError } from "../indexer/log-follower.ts";
import type { Json, ResultRequest } from "./result.ts";
import { ResultBuildError } from "./result.ts";

type Pair<T> = readonly [T, T];

export type VerifyRequest = {
  readonly proof: Hex;
  readonly statement: TransferStatement;
  readonly memos: Pair<Hex>;
  readonly token: Address;
};

export type PoolSnapshot = {
  readonly nonce: bigint;
  readonly root: Hex;
  readonly tree: NoteTree;
  readonly recentRoots: ReadonlyArray<Hex>;
};

export type TransactChain = {
  readonly chainId: bigint;
  readonly pool: Address;
  readonly view: () => Promise<Result<PoolSnapshot, ChainReadError>>;
  readonly spent: (nullifiers: Pair<Hex>) => Promise<Result<Pair<boolean>, ChainReadError>>;
  readonly assetOf: (token: Address) => Promise<Result<number, ChainReadError>>;
};

export type TransactLimits = {
  readonly networkFee: bigint;
  readonly maxProofBytes: number;
};

export type VerifyProof = (
  parameters: VerifyPrivateSendParameters,
) => Result<TransferStatement, VerifyPrivateSendError>;

export type TransactDeps = TransactLimits & {
  readonly chain: TransactChain;
  readonly verifyProof: VerifyProof;
};

export class VerifyRequestFormatError extends TaggedError("VerifyRequestFormatError")<{
  message: string;
}> {}

export class ProofTooLargeError extends TaggedError("ProofTooLargeError")<{
  bytes: number;
  maxBytes: number;
  message: string;
}> {}

export class InvalidMemoError extends TaggedError("InvalidMemoError")<{
  index: number;
  message: string;
}> {}

export class FeeTooLowError extends TaggedError("FeeTooLowError")<{
  fee: bigint;
  networkFee: bigint;
  message: string;
}> {}

export class MemoHashMismatchError extends TaggedError("MemoHashMismatchError")<{
  message: string;
}> {}

export class UnknownTokenError extends TaggedError("UnknownTokenError")<{
  token: Address;
  asset: number;
  message: string;
}> {}

export class UnknownRootError extends TaggedError("UnknownRootError")<{
  root: Hex;
  message: string;
}> {}

export class DuplicateNullifierError extends TaggedError("DuplicateNullifierError")<{
  message: string;
}> {}

export class NullifierSpentError extends TaggedError("NullifierSpentError")<{
  nullifier: Hex;
  message: string;
}> {}

export class InvalidProofError extends TaggedError("InvalidProofError")<{
  message: string;
  cause?: unknown;
}> {}

export type CheapCheckError =
  | VerifyRequestFormatError
  | ProofTooLargeError
  | InvalidMemoError
  | FeeTooLowError
  | MemoHashMismatchError
  | UnknownTokenError
  | UnknownRootError
  | DuplicateNullifierError
  | NullifierSpentError
  | ChainReadError;

export type TransactCheckError = CheapCheckError | InvalidProofError;

export const TRANSACT_CHECK_ERRORS = [
  VerifyRequestFormatError,
  ProofTooLargeError,
  InvalidMemoError,
  FeeTooLowError,
  MemoHashMismatchError,
  UnknownTokenError,
  UnknownRootError,
  DuplicateNullifierError,
  NullifierSpentError,
  ChainReadError,
  InvalidProofError,
] as const;

export const isTransactCheckError = (value: unknown): value is TransactCheckError =>
  TRANSACT_CHECK_ERRORS.some((type) => type.is(value));

const isObject = (value: unknown): value is object =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isStrictHex = (value: unknown): value is Hex =>
  typeof value === "string" && isHex(value, { strict: true }) && value.length % 2 === 0;

const isMemoPair = (value: unknown): value is Pair<Hex> =>
  Array.isArray(value) && value.length === 2 && value.every(isStrictHex);

const isToken = (value: unknown): value is string =>
  typeof value === "string" && isAddress(value, { strict: false });

const BAD_FORM = new VerifyRequestFormatError({
  message:
    "A verify request needs the proof as 0x and then hex, the library statement of the private send, the 2 memos as 0x and then hex, and the token address.",
});

export const decodeVerifyRequest = (
  value: unknown,
): Result<VerifyRequest, VerifyRequestFormatError> =>
  isObject(value) &&
  "proof" in value &&
  isStrictHex(value.proof) &&
  value.proof.length > 2 &&
  "statement" in value &&
  isTransferStatement(value.statement) &&
  "memos" in value &&
  isMemoPair(value.memos) &&
  "token" in value &&
  isToken(value.token)
    ? Result.ok({
        proof: value.proof,
        statement: value.statement,
        memos: value.memos,
        token: getAddress(value.token),
      })
    : Result.err(BAD_FORM);

export const verifyRequestInput = (request: VerifyRequest): Json => ({
  proof: request.proof,
  statement: {
    air: request.statement.air,
    roots: [...request.statement.roots],
    nullifiers: [...request.statement.nullifiers],
    commitments: [...request.statement.commitments],
    asset: request.statement.asset,
    fee: request.statement.fee,
    memoHash: request.statement.memoHash,
  },
  memos: [...request.memos],
  token: request.token,
});

export const transactRequest = (request: VerifyRequest): ResultRequest => ({
  kind: "transact",
  input: verifyRequestInput(request),
});

export const proofHashOf = (request: VerifyRequest): Hex => keccak256(request.proof);

const proofBytes = (request: VerifyRequest): number => (request.proof.length - 2) / 2;

const checkSize = (
  limits: TransactLimits,
  request: VerifyRequest,
): Result<VerifyRequest, ProofTooLargeError> =>
  proofBytes(request) <= limits.maxProofBytes
    ? Result.ok(request)
    : Result.err(
        new ProofTooLargeError({
          bytes: proofBytes(request),
          maxBytes: limits.maxProofBytes,
          message: `The proof has ${proofBytes(request)} bytes, and a node takes at most ${limits.maxProofBytes}.`,
        }),
      );

const formatOf = (memo: Hex): string | undefined =>
  Result.try(() => memoFormat(hexToBytes(memo))).unwrapOr(undefined);

const checkMemos = (request: VerifyRequest): Result<VerifyRequest, InvalidMemoError> => {
  const index = request.memos.findIndex((memo) => formatOf(memo) === undefined);
  return index === -1
    ? Result.ok(request)
    : Result.err(
        new InvalidMemoError({
          index,
          message: `Memo ${index + 1} is not a tagged memo (101 bytes) or a handshake memo (1317 bytes).`,
        }),
      );
};

const checkFee = (
  limits: TransactLimits,
  request: VerifyRequest,
): Result<VerifyRequest, FeeTooLowError> => {
  const fee = BigInt(request.statement.fee);
  return fee >= limits.networkFee
    ? Result.ok(request)
    : Result.err(
        new FeeTooLowError({
          fee,
          networkFee: limits.networkFee,
          message: `The fee of the proof is ${fee} base units, and the Network fee is ${limits.networkFee}.`,
        }),
      );
};

const memoBytes = (request: VerifyRequest): Pair<Uint8Array> => [
  hexToBytes(request.memos[0]),
  hexToBytes(request.memos[1]),
];

const checkMemoHash = (
  chain: TransactChain,
  request: VerifyRequest,
): Result<VerifyRequest, MemoHashMismatchError> =>
  privateSendMemoHash({ chainId: chain.chainId, pool: chain.pool, memos: memoBytes(request) })
    .map((memoHash) => memoHash.slice(2))
    .unwrapOr(undefined) === request.statement.memoHash
    ? Result.ok(request)
    : Result.err(
        new MemoHashMismatchError({
          message:
            "The memo hash of the proof is not the hash of this chain, this Pool and the 2 memos.",
        }),
      );

const toData = (request: VerifyRequest): Result<PrivateSendData, VerifyRequestFormatError> =>
  privateSendData({
    statement: request.statement,
    token: request.token,
    memos: request.memos,
  }).mapError((error) => new VerifyRequestFormatError({ message: error.message }));

const checkToken = async (
  chain: TransactChain,
  data: PrivateSendData,
): Promise<Result<PrivateSendData, UnknownTokenError | ChainReadError>> =>
  (await chain.assetOf(data.token)).andThen((asset) =>
    asset !== 0 && asset === data.asset
      ? Result.ok(data)
      : Result.err(
          new UnknownTokenError({
            token: data.token,
            asset: data.asset,
            message: `The Pool has no token ${data.token} with asset ${data.asset}.`,
          }),
        ),
  );

const sameHex = (left: Hex, right: Hex): boolean => left.toLowerCase() === right.toLowerCase();

const checkRoots = (
  view: PoolSnapshot,
  data: PrivateSendData,
): Result<PoolSnapshot, UnknownRootError> => {
  const unknown = data.roots.find(
    (root) => !view.recentRoots.some((recent) => sameHex(recent, root)),
  );
  return unknown === undefined
    ? Result.ok(view)
    : Result.err(
        new UnknownRootError({
          root: unknown,
          message: "The proof uses a root that is not one of the recent roots of the Pool.",
        }),
      );
};

const checkDistinct = (data: PrivateSendData): Result<PrivateSendData, DuplicateNullifierError> =>
  sameHex(data.nullifiers[0], data.nullifiers[1])
    ? Result.err(
        new DuplicateNullifierError({ message: "The proof spends the same note two times." }),
      )
    : Result.ok(data);

const checkUnspent = async (
  chain: TransactChain,
  data: PrivateSendData,
): Promise<Result<PrivateSendData, NullifierSpentError | ChainReadError>> =>
  (await chain.spent(data.nullifiers)).andThen((spent) => {
    const at = spent.findIndex(Boolean);
    const nullifier = data.nullifiers[at === 1 ? 1 : 0];
    return at === -1
      ? Result.ok(data)
      : Result.err(
          new NullifierSpentError({
            nullifier,
            message: "The proof spends a note that is already spent.",
          }),
        );
  });

export type CheckedTransact = {
  readonly request: VerifyRequest;
  readonly proofHash: Hex;
  readonly data: PrivateSendData;
  readonly view: PoolSnapshot;
};

export const cheapChecks = (
  deps: TransactDeps,
  request: VerifyRequest,
): Promise<Result<CheckedTransact, CheapCheckError>> =>
  Result.gen(async function* () {
    yield* checkSize(deps, request);
    yield* checkMemos(request);
    yield* checkFee(deps, request);
    yield* checkMemoHash(deps.chain, request);
    const data = yield* toData(request);
    yield* Result.await(checkToken(deps.chain, data));
    const view = yield* Result.await(deps.chain.view());
    yield* checkRoots(view, data);
    yield* checkDistinct(data);
    yield* Result.await(checkUnspent(deps.chain, data));
    return Result.ok({ request, proofHash: proofHashOf(request), data, view });
  });

const checkStark = (
  deps: TransactDeps,
  checked: CheckedTransact,
): Result<CheckedTransact, InvalidProofError> =>
  deps
    .verifyProof({
      chainId: deps.chain.chainId,
      pool: deps.chain.pool,
      memos: memoBytes(checked.request),
      statement: checked.request.statement,
      proof: hexToBytes(checked.request.proof),
    })
    .map(() => checked)
    .mapError(
      (cause) =>
        new InvalidProofError({
          message: "The STARK proof does not verify for this statement.",
          cause,
        }),
    );

export const verifyTransact = (
  deps: TransactDeps,
  request: VerifyRequest,
): Promise<Result<CheckedTransact, TransactCheckError>> =>
  Result.gen(async function* () {
    const checked = yield* Result.await(cheapChecks(deps, request));
    return checkStark(deps, checked);
  });

const bare = (value: Hex): string => value.slice(2).toLowerCase();

const newRootOf = (checked: CheckedTransact): Result<Hex, InvalidProofError> =>
  appendLeaves(checked.view.tree, checked.data.commitments.map(bare))
    .andThen(noteTreeRoot)
    .map((root): Hex => `0x${root}`)
    .mapError(
      (cause) =>
        new InvalidProofError({
          message: "The new commitments of the proof cannot go into the note tree.",
          cause,
        }),
    );

export const transactFields = (
  deps: TransactDeps,
  checked: CheckedTransact,
): Result<SignedResultFields, InvalidProofError | VerifyRequestFormatError> =>
  Result.gen(function* () {
    const newRoot = yield* newRootOf(checked);
    const publicData = yield* encodeTransactData(checked.data).mapError(
      (error) => new VerifyRequestFormatError({ message: error.message }),
    );
    const fields: SignedResultFields = {
      chainId: deps.chain.chainId,
      pool: deps.chain.pool,
      kind: "transact",
      proofHash: checked.proofHash,
      publicData,
      oldRoot: checked.view.root,
      newRoot,
      nonce: checked.view.nonce,
    };
    return Result.ok(fields);
  });

export const buildTransact =
  (deps: TransactDeps) =>
  (request: ResultRequest): Promise<Result<SignedResultFields, ResultBuildError>> =>
    Result.gen(async function* () {
      const decoded = yield* decodeVerifyRequest(request.input);
      const checked = yield* Result.await(verifyTransact(deps, decoded));
      return transactFields(deps, checked);
    }).then((result) =>
      result.mapError(
        (check) =>
          new ResultBuildError({ kind: "transact", message: check.message, check, cause: check }),
      ),
    );

export const libraryVerifyProof: VerifyProof = (parameters) => verifyPrivateSend(parameters);
