import {
  appendLeaves,
  encodeUnshieldData,
  isUnshieldStatement,
  noteTreeRoot,
  unshieldData,
  unshieldMemoHash,
  verifyUnshield,
} from "@ghostbags/crypto";
import type {
  SignedResultFields,
  UnshieldData,
  UnshieldStatement,
  VerifyUnshieldError,
  VerifyUnshieldParameters,
} from "@ghostbags/crypto";
import { Result, TaggedError } from "better-result";
import type { Address, Hex } from "viem";
import { getAddress, hexToBytes, keccak256 } from "viem";
import type { ChainReadError } from "../indexer/log-follower.ts";
import type { Json } from "./result.ts";
import type {
  FeeTooLowError,
  PoolSnapshot,
  ProofTooLargeError,
  TokenTransfer,
  TransactChain,
  TransactLimits,
  UnknownRootError,
  UnknownTokenError,
  UnshieldQuote,
} from "./transact-shared.ts";
import {
  bare,
  checkNetworkFee,
  checkProofSize,
  checkRecentRoots,
  checkTokenAsset,
  InvalidMemoError,
  InvalidProofError,
  isObject,
  isStrictHex,
  isToken,
  MemoHashMismatchError,
  memoFormatOf,
  NullifierSpentError,
  VerifyRequestFormatError,
} from "./transact-shared.ts";

export type UnshieldRequest = {
  readonly proof: Hex;
  readonly statement: UnshieldStatement;
  readonly token: Address;
  readonly appId: bigint;
  readonly maxAppFeeBps: number;
  readonly changeMemo: Hex;
};

export type VerifyUnshieldProof = (
  parameters: VerifyUnshieldParameters,
) => Result<UnshieldStatement, VerifyUnshieldError>;

export type UnshieldDeps = TransactLimits & {
  readonly chain: TransactChain;
  readonly verifyUnshieldProof: VerifyUnshieldProof;
};

export class AppFeeTooHighError extends TaggedError("AppFeeTooHighError")<{
  appId: bigint;
  appFeeBps: number;
  maxAppFeeBps: number;
  message: string;
}> {}

export class TokenTransferRefusedError extends TaggedError("TokenTransferRefusedError")<{
  token: Address;
  to: Address;
  amount: bigint;
  message: string;
}> {}

export type UnshieldCheckError =
  | VerifyRequestFormatError
  | ProofTooLargeError
  | InvalidMemoError
  | FeeTooLowError
  | MemoHashMismatchError
  | UnknownTokenError
  | AppFeeTooHighError
  | UnknownRootError
  | NullifierSpentError
  | TokenTransferRefusedError
  | ChainReadError;

export type CheckedUnshield = {
  readonly action: "unshield";
  readonly request: UnshieldRequest;
  readonly proofHash: Hex;
  readonly data: UnshieldData;
  readonly quote: UnshieldQuote;
  readonly view: PoolSnapshot;
};

const U16_LIMIT = 2 ** 16;

const DECIMAL = /^(?:0|[1-9][0-9]*)$/;

const isAppId = (value: unknown): value is string =>
  typeof value === "string" && DECIMAL.test(value) && BigInt(value) < 2n ** 256n;

const isBps = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 0 && value < U16_LIMIT;

const BAD_FORM = new VerifyRequestFormatError({
  message:
    "An unshield verify request needs the proof as 0x and then hex, the library statement of the unshield, the token address, the App ID as a decimal string, the max App fee in basis points and the change memo as 0x and then hex (0x when the whole note leaves).",
});

export const isUnshieldInput = (value: unknown): boolean =>
  isObject(value) && "statement" in value && isUnshieldStatement(value.statement);

export const decodeUnshieldRequest = (
  value: unknown,
): Result<UnshieldRequest, VerifyRequestFormatError> =>
  isObject(value) &&
  "proof" in value &&
  isStrictHex(value.proof) &&
  value.proof.length > 2 &&
  "statement" in value &&
  isUnshieldStatement(value.statement) &&
  "token" in value &&
  isToken(value.token) &&
  "appId" in value &&
  isAppId(value.appId) &&
  "maxAppFeeBps" in value &&
  isBps(value.maxAppFeeBps) &&
  "changeMemo" in value &&
  isStrictHex(value.changeMemo)
    ? Result.ok({
        proof: value.proof,
        statement: value.statement,
        token: getAddress(value.token),
        appId: BigInt(value.appId),
        maxAppFeeBps: value.maxAppFeeBps,
        changeMemo: value.changeMemo,
      })
    : Result.err(BAD_FORM);

export const unshieldRequestInput = (request: UnshieldRequest): Json => ({
  proof: request.proof,
  statement: {
    air: request.statement.air,
    root: request.statement.root,
    nullifier: request.statement.nullifier,
    amount: request.statement.amount,
    fee: request.statement.fee,
    asset: request.statement.asset,
    changeCommitment: request.statement.changeCommitment,
    recipient: request.statement.recipient,
    memoHash: request.statement.memoHash,
    call: null,
  },
  token: request.token,
  appId: request.appId.toString(),
  maxAppFeeBps: request.maxAppFeeBps,
  changeMemo: request.changeMemo,
});

const checkChangeMemo = (request: UnshieldRequest): Result<Hex, InvalidMemoError> => {
  const hasChange = request.statement.changeCommitment !== null;
  if (!hasChange) {
    return request.changeMemo === "0x"
      ? Result.ok(request.changeMemo)
      : Result.err(
          new InvalidMemoError({
            index: 0,
            message: "The whole note leaves, so the unshield has no change memo (send 0x).",
          }),
        );
  }
  return memoFormatOf(request.changeMemo) === undefined
    ? Result.err(
        new InvalidMemoError({
          index: 0,
          message:
            "The change memo is not a tagged memo (101 bytes) or a handshake memo (1317 bytes).",
        }),
      )
    : Result.ok(request.changeMemo);
};

const bindingOf = (chain: TransactChain, request: UnshieldRequest) => ({
  chainId: chain.chainId,
  pool: chain.pool,
  appId: request.appId,
  maxAppFeeBps: request.maxAppFeeBps,
  token: request.token,
  changeMemo: hexToBytes(request.changeMemo),
});

const checkMemoHash = (
  chain: TransactChain,
  request: UnshieldRequest,
): Result<UnshieldRequest, MemoHashMismatchError> =>
  unshieldMemoHash(bindingOf(chain, request)).map(bare).unwrapOr(undefined) ===
  request.statement.memoHash
    ? Result.ok(request)
    : Result.err(
        new MemoHashMismatchError({
          message:
            "The memo hash of the proof is not the hash of this chain, this Pool, the App, the max App fee, the token and the change memo.",
        }),
      );

const toData = (request: UnshieldRequest): Result<UnshieldData, VerifyRequestFormatError> =>
  unshieldData({
    statement: request.statement,
    token: request.token,
    appId: request.appId,
    maxAppFeeBps: request.maxAppFeeBps,
    changeMemo: request.changeMemo,
  }).mapError((error) => new VerifyRequestFormatError({ message: error.message }));

const checkAppFee = async (
  chain: TransactChain,
  data: UnshieldData,
): Promise<Result<UnshieldQuote, AppFeeTooHighError | ChainReadError>> =>
  (await chain.quoteUnshield(data.token, data.amount, data.appId)).andThen((quote) =>
    quote.appFeeBps <= data.maxAppFeeBps
      ? Result.ok(quote)
      : Result.err(
          new AppFeeTooHighError({
            appId: data.appId,
            appFeeBps: quote.appFeeBps,
            maxAppFeeBps: data.maxAppFeeBps,
            message: `The App fee of App ${data.appId} is ${quote.appFeeBps} basis points, above the max App fee of ${data.maxAppFeeBps} in the proof.`,
          }),
        ),
  );

const checkUnspent = async (
  chain: TransactChain,
  data: UnshieldData,
): Promise<Result<UnshieldData, NullifierSpentError | ChainReadError>> =>
  (await chain.spent([data.nullifier, data.nullifier])).andThen(([spent]) =>
    spent
      ? Result.err(
          new NullifierSpentError({
            nullifier: data.nullifier,
            message: "The proof spends a note that is already spent.",
          }),
        )
      : Result.ok(data),
  );

export const unshieldTransfers = (
  data: UnshieldData,
  quote: UnshieldQuote,
): ReadonlyArray<TokenTransfer> =>
  [
    { token: data.token, to: quote.protocolFeeRecipient, amount: quote.protocolFee },
    { token: data.token, to: quote.appFeeRecipient, amount: quote.appFee },
    { token: data.token, to: data.recipient, amount: quote.netAmount },
  ].filter((transfer) => transfer.amount > 0n);

const refused = (transfer: TokenTransfer): TokenTransferRefusedError =>
  new TokenTransferRefusedError({
    ...transfer,
    message: `The token ${transfer.token} refuses a transfer of ${transfer.amount} from the Pool to ${transfer.to}, so the unshield would revert.`,
  });

const checkTransfers = async (
  chain: TransactChain,
  transfers: ReadonlyArray<TokenTransfer>,
): Promise<Result<void, TokenTransferRefusedError | ChainReadError>> => {
  for (const transfer of transfers) {
    const can = await chain.poolCanPay(transfer);
    if (can.isErr()) {
      return Result.err(can.error);
    }
    if (!can.value) {
      return Result.err(refused(transfer));
    }
  }
  return Result.ok();
};

export const unshieldCheapChecks = (
  deps: UnshieldDeps,
  request: UnshieldRequest,
): Promise<Result<CheckedUnshield, UnshieldCheckError>> =>
  Result.gen(async function* () {
    yield* checkProofSize(deps, request.proof);
    yield* checkChangeMemo(request);
    yield* checkNetworkFee(deps, BigInt(request.statement.fee));
    yield* checkMemoHash(deps.chain, request);
    const data = yield* toData(request);
    yield* Result.await(checkTokenAsset(deps.chain, data.token, data.asset));
    const quote = yield* Result.await(checkAppFee(deps.chain, data));
    const view = yield* Result.await(deps.chain.view());
    yield* checkRecentRoots(view, [data.root]);
    yield* Result.await(checkUnspent(deps.chain, data));
    yield* Result.await(checkTransfers(deps.chain, unshieldTransfers(data, quote)));
    return Result.ok({
      action: "unshield" as const,
      request,
      proofHash: keccak256(request.proof),
      data,
      quote,
      view,
    });
  });

export const checkUnshieldStark = (
  deps: UnshieldDeps,
  checked: CheckedUnshield,
): Result<CheckedUnshield, InvalidProofError> =>
  deps
    .verifyUnshieldProof({
      ...bindingOf(deps.chain, checked.request),
      statement: checked.request.statement,
      proof: hexToBytes(checked.request.proof),
    })
    .map(() => checked)
    .mapError(
      (cause) =>
        new InvalidProofError({
          message: "The STARK proof does not verify for this unshield statement.",
          cause,
        }),
    );

const newRootOf = (checked: CheckedUnshield): Result<Hex, InvalidProofError> =>
  checked.data.changeCommitment === "0x"
    ? Result.ok(checked.view.root)
    : appendLeaves(checked.view.tree, [bare(checked.data.changeCommitment)])
        .andThen(noteTreeRoot)
        .map((root): Hex => `0x${root}`)
        .mapError(
          (cause) =>
            new InvalidProofError({
              message: "The change note of the unshield cannot go into the note tree.",
              cause,
            }),
        );

export const unshieldFields = (
  chain: TransactChain,
  checked: CheckedUnshield,
): Result<SignedResultFields, InvalidProofError | VerifyRequestFormatError> =>
  Result.gen(function* () {
    const newRoot = yield* newRootOf(checked);
    const publicData = yield* encodeUnshieldData(checked.data).mapError(
      (error) => new VerifyRequestFormatError({ message: error.message }),
    );
    return Result.ok({
      chainId: chain.chainId,
      pool: chain.pool,
      kind: "transact" as const,
      proofHash: checked.proofHash,
      publicData,
      oldRoot: checked.view.root,
      newRoot,
      nonce: checked.view.nonce,
    });
  });

export const libraryVerifyUnshieldProof: VerifyUnshieldProof = (parameters) =>
  verifyUnshield(parameters);
