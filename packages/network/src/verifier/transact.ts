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
  PrivateSendData,
  SignedResultFields,
  TransferStatement,
  VerifyPrivateSendError,
  VerifyPrivateSendParameters,
} from "@ghostbags/crypto";
import { Result, TaggedError } from "better-result";
import type { Address, Hex } from "viem";
import { getAddress, hexToBytes, keccak256 } from "viem";
import { ChainReadError } from "../indexer/log-follower.ts";
import type { Json, ResultRequest } from "./result.ts";
import { ResultBuildError } from "./result.ts";
import type { PoolSnapshot, TransactChain, TransactLimits } from "./transact-shared.ts";
import {
  bare,
  checkNetworkFee,
  checkProofSize,
  checkRecentRoots,
  checkTokenAsset,
  FeeTooLowError,
  InvalidMemoError,
  InvalidProofError,
  isObject,
  isStrictHex,
  isToken,
  MemoHashMismatchError,
  memoFormatOf,
  NullifierSpentError,
  ProofTooLargeError,
  sameHex,
  UnknownRootError,
  UnknownTokenError,
  VerifyRequestFormatError,
} from "./transact-shared.ts";
import type { CheckedUnshield, UnshieldRequest, VerifyUnshieldProof } from "./unshield.ts";
import {
  AppFeeTooHighError,
  checkUnshieldStark,
  decodeUnshieldRequest,
  isUnshieldInput,
  libraryVerifyUnshieldProof,
  TokenTransferRefusedError,
  unshieldCheapChecks,
  unshieldFields,
  unshieldRequestInput,
} from "./unshield.ts";

export type {
  PoolSnapshot,
  TokenTransfer,
  TransactChain,
  TransactLimits,
  UnshieldQuote,
} from "./transact-shared.ts";
export {
  FeeTooLowError,
  InvalidMemoError,
  InvalidProofError,
  MemoHashMismatchError,
  NullifierSpentError,
  ProofTooLargeError,
  UnknownRootError,
  UnknownTokenError,
  VerifyRequestFormatError,
} from "./transact-shared.ts";

type Pair<T> = readonly [T, T];

export type PrivateSendRequest = {
  readonly proof: Hex;
  readonly statement: TransferStatement;
  readonly memos: Pair<Hex>;
  readonly token: Address;
};

export type VerifyRequest = PrivateSendRequest | UnshieldRequest;

export type VerifyProof = (
  parameters: VerifyPrivateSendParameters,
) => Result<TransferStatement, VerifyPrivateSendError>;

export type TransactDeps = TransactLimits & {
  readonly chain: TransactChain;
  readonly verifyProof: VerifyProof;
  readonly verifyUnshieldProof?: VerifyUnshieldProof;
};

export class DuplicateNullifierError extends TaggedError("DuplicateNullifierError")<{
  message: string;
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
  | AppFeeTooHighError
  | TokenTransferRefusedError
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
  AppFeeTooHighError,
  TokenTransferRefusedError,
  ChainReadError,
  InvalidProofError,
] as const;

export const isTransactCheckError = (value: unknown): value is TransactCheckError =>
  TRANSACT_CHECK_ERRORS.some((type) => type.is(value));

export const isUnshieldRequest = (request: VerifyRequest): request is UnshieldRequest =>
  !("memos" in request);

const isMemoPair = (value: unknown): value is Pair<Hex> =>
  Array.isArray(value) && value.length === 2 && value.every(isStrictHex);

const BAD_FORM = new VerifyRequestFormatError({
  message:
    "A verify request needs the proof as 0x and then hex, the library statement of the private send, the 2 memos as 0x and then hex, and the token address.",
});

const decodePrivateSendRequest = (
  value: unknown,
): Result<PrivateSendRequest, VerifyRequestFormatError> =>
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

export const decodeVerifyRequest = (
  value: unknown,
): Result<VerifyRequest, VerifyRequestFormatError> =>
  isUnshieldInput(value) ? decodeUnshieldRequest(value) : decodePrivateSendRequest(value);

const privateSendInput = (request: PrivateSendRequest): Json => ({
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

export const verifyRequestInput = (request: VerifyRequest): Json =>
  isUnshieldRequest(request) ? unshieldRequestInput(request) : privateSendInput(request);

export const transactRequest = (request: VerifyRequest): ResultRequest => ({
  kind: "transact",
  input: verifyRequestInput(request),
});

export const proofHashOf = (request: VerifyRequest): Hex => keccak256(request.proof);

const checkMemos = (request: PrivateSendRequest): Result<PrivateSendRequest, InvalidMemoError> => {
  const index = request.memos.findIndex((memo) => memoFormatOf(memo) === undefined);
  return index === -1
    ? Result.ok(request)
    : Result.err(
        new InvalidMemoError({
          index,
          message: `Memo ${index + 1} is not a tagged memo (101 bytes) or a handshake memo (1317 bytes).`,
        }),
      );
};

const memoBytes = (request: PrivateSendRequest): Pair<Uint8Array> => [
  hexToBytes(request.memos[0]),
  hexToBytes(request.memos[1]),
];

const checkMemoHash = (
  chain: TransactChain,
  request: PrivateSendRequest,
): Result<PrivateSendRequest, MemoHashMismatchError> =>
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

const toData = (request: PrivateSendRequest): Result<PrivateSendData, VerifyRequestFormatError> =>
  privateSendData({
    statement: request.statement,
    token: request.token,
    memos: request.memos,
  }).mapError((error) => new VerifyRequestFormatError({ message: error.message }));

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

export type CheckedPrivateSend = {
  readonly action: "privateSend";
  readonly request: PrivateSendRequest;
  readonly proofHash: Hex;
  readonly data: PrivateSendData;
  readonly view: PoolSnapshot;
};

export type CheckedTransact = CheckedPrivateSend | CheckedUnshield;

const privateSendCheapChecks = (
  deps: TransactDeps,
  request: PrivateSendRequest,
): Promise<Result<CheckedPrivateSend, CheapCheckError>> =>
  Result.gen(async function* () {
    yield* checkProofSize(deps, request.proof);
    yield* checkMemos(request);
    yield* checkNetworkFee(deps, BigInt(request.statement.fee));
    yield* checkMemoHash(deps.chain, request);
    const data = yield* toData(request);
    yield* Result.await(checkTokenAsset(deps.chain, data.token, data.asset));
    const view = yield* Result.await(deps.chain.view());
    yield* checkRecentRoots(view, data.roots);
    yield* checkDistinct(data);
    yield* Result.await(checkUnspent(deps.chain, data));
    return Result.ok({
      action: "privateSend" as const,
      request,
      proofHash: proofHashOf(request),
      data,
      view,
    });
  });

const unshieldDeps = (deps: TransactDeps) => ({
  chain: deps.chain,
  networkFee: deps.networkFee,
  maxProofBytes: deps.maxProofBytes,
  verifyUnshieldProof: deps.verifyUnshieldProof ?? libraryVerifyUnshieldProof,
});

export const cheapChecks = (
  deps: TransactDeps,
  request: VerifyRequest,
): Promise<Result<CheckedTransact, CheapCheckError>> =>
  isUnshieldRequest(request)
    ? unshieldCheapChecks(unshieldDeps(deps), request)
    : privateSendCheapChecks(deps, request);

const checkPrivateSendStark = (
  deps: TransactDeps,
  checked: CheckedPrivateSend,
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

const checkStark = (
  deps: TransactDeps,
  checked: CheckedTransact,
): Result<CheckedTransact, InvalidProofError> =>
  checked.action === "unshield"
    ? checkUnshieldStark(unshieldDeps(deps), checked)
    : checkPrivateSendStark(deps, checked);

export const verifyTransact = (
  deps: TransactDeps,
  request: VerifyRequest,
): Promise<Result<CheckedTransact, TransactCheckError>> =>
  Result.gen(async function* () {
    const checked = yield* Result.await(cheapChecks(deps, request));
    return checkStark(deps, checked);
  });

const newRootOf = (checked: CheckedPrivateSend): Result<Hex, InvalidProofError> =>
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

const privateSendFields = (
  deps: TransactDeps,
  checked: CheckedPrivateSend,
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

export const transactFields = (
  deps: TransactDeps,
  checked: CheckedTransact,
): Result<SignedResultFields, InvalidProofError | VerifyRequestFormatError> =>
  checked.action === "unshield"
    ? unshieldFields(deps.chain, checked)
    : privateSendFields(deps, checked);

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
