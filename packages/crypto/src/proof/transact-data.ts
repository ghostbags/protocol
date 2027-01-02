import { Result, TaggedError } from "better-result";
import {
  decodeAbiParameters,
  encodeAbiParameters,
  getAddress,
  hexToBytes,
  isAddress,
  isHex,
} from "viem";
import type { Address } from "viem";
import { privateSendMemoHash, TRANSFER_AIR_ID } from "./transfer.ts";
import type { TransferStatement } from "./transfer.ts";
import type { DigestFieldError, ProofChain } from "../digest/result-digest.ts";
import { isDigest } from "../field/digest.ts";
import type { Hex } from "../vectors/file.ts";

export const PRIVATE_SEND_ACTION = 0;

const U128_LIMIT = 2n ** 128n;
const U32_LIMIT = 2 ** 32;

type Pair<T> = readonly [T, T];

export type PrivateSendData = {
  readonly roots: Pair<Hex>;
  readonly nullifiers: Pair<Hex>;
  readonly commitments: Pair<Hex>;
  readonly token: Address;
  readonly asset: number;
  readonly fee: bigint;
  readonly memoHash: Hex;
  readonly memos: Pair<Hex>;
};

export class TransactDataError extends TaggedError("TransactDataError")<{
  field: string;
  message: string;
  cause?: unknown;
}> {}

const invalid = (field: string, expected: string, cause?: unknown): TransactDataError =>
  new TransactDataError({
    field,
    message: `The "${field}" field of the transact public data must be ${expected}.`,
    cause,
  });

export const TRANSACT_DATA_PARAMETERS = [
  { name: "action", type: "uint8" },
  {
    name: "data",
    type: "tuple",
    components: [
      { name: "roots", type: "bytes[2]" },
      { name: "nullifiers", type: "bytes[2]" },
      { name: "commitments", type: "bytes[2]" },
      { name: "token", type: "address" },
      { name: "asset", type: "uint32" },
      { name: "fee", type: "uint256" },
      { name: "memoHash", type: "bytes32" },
      { name: "memos", type: "bytes[2]" },
    ],
  },
] as const;

const bare = (value: Hex): string => value.slice(2).toLowerCase();

const prefixed = (value: string): Hex => `0x${value.toLowerCase()}`;

const pairOf = <T>(items: ReadonlyArray<T>): Pair<T> | undefined => {
  const [left, right] = items;
  return items.length === 2 && left !== undefined && right !== undefined
    ? [left, right]
    : undefined;
};

const digestPair = (
  field: string,
  items: ReadonlyArray<string>,
): Result<Pair<Hex>, TransactDataError> => {
  const pair = pairOf(items);
  return pair !== undefined && pair.every(isDigest)
    ? Result.ok([prefixed(pair[0]), prefixed(pair[1])])
    : Result.err(invalid(field, "a list of 2 digests of 48 bytes"));
};

const memoPair = (memos: ReadonlyArray<Hex>): Result<Pair<Hex>, TransactDataError> => {
  const pair = pairOf(memos);
  return pair !== undefined && pair.every((memo) => isHex(memo, { strict: true }))
    ? Result.ok([prefixed(bare(pair[0])), prefixed(bare(pair[1]))])
    : Result.err(invalid("memos", "a list of 2 memos as 0x and then hex"));
};

const checkToken = (token: string): Result<Address, TransactDataError> =>
  isAddress(token, { strict: false })
    ? Result.ok(getAddress(token))
    : Result.err(invalid("token", "a 20-byte address"));

const checkAsset = (asset: number): Result<number, TransactDataError> =>
  Number.isInteger(asset) && asset >= 0 && asset < U32_LIMIT
    ? Result.ok(asset)
    : Result.err(invalid("asset", "a whole number from 0 to 2^32 - 1"));

const MEMO_HASH = /^[0-9a-f]{64}$/;

const checkMemoHash = (memoHash: string): Result<Hex, TransactDataError> =>
  MEMO_HASH.test(memoHash)
    ? Result.ok(prefixed(memoHash))
    : Result.err(invalid("memoHash", "32 bytes"));

const checkFee = (fee: bigint): Result<bigint, TransactDataError> =>
  fee >= 0n && fee < U128_LIMIT
    ? Result.ok(fee)
    : Result.err(invalid("fee", "an amount from 0 to 2^128 - 1 base units"));

const checkData = (data: PrivateSendData): Result<PrivateSendData, TransactDataError> =>
  Result.gen(function* () {
    const roots = yield* digestPair("roots", data.roots.map(bare));
    const nullifiers = yield* digestPair("nullifiers", data.nullifiers.map(bare));
    const commitments = yield* digestPair("commitments", data.commitments.map(bare));
    const token = yield* checkToken(data.token);
    const asset = yield* checkAsset(data.asset);
    const fee = yield* checkFee(data.fee);
    const memoHash = yield* checkMemoHash(bare(data.memoHash));
    const memos = yield* memoPair(data.memos);
    return Result.ok({ roots, nullifiers, commitments, token, asset, fee, memoHash, memos });
  });

export type PrivateSendDataParameters = {
  readonly statement: TransferStatement;
  readonly token: string;
  readonly memos: ReadonlyArray<Hex>;
};

export const privateSendData = (
  parameters: PrivateSendDataParameters,
): Result<PrivateSendData, TransactDataError> =>
  Result.gen(function* () {
    const roots = yield* digestPair("roots", parameters.statement.roots);
    const nullifiers = yield* digestPair("nullifiers", parameters.statement.nullifiers);
    const commitments = yield* digestPair("commitments", parameters.statement.commitments);
    const token = yield* checkToken(parameters.token);
    const asset = yield* checkAsset(parameters.statement.asset);
    const fee = yield* checkFee(BigInt(parameters.statement.fee));
    const memoHash = yield* checkMemoHash(parameters.statement.memoHash);
    const memos = yield* memoPair(parameters.memos);
    return Result.ok({ roots, nullifiers, commitments, token, asset, fee, memoHash, memos });
  });

export const encodeTransactData = (data: PrivateSendData): Result<Hex, TransactDataError> =>
  checkData(data).map((checked) =>
    encodeAbiParameters(TRANSACT_DATA_PARAMETERS, [
      PRIVATE_SEND_ACTION,
      {
        roots: checked.roots,
        nullifiers: checked.nullifiers,
        commitments: checked.commitments,
        token: checked.token,
        asset: checked.asset,
        fee: checked.fee,
        memoHash: checked.memoHash,
        memos: checked.memos,
      },
    ]),
  );

const notAbi = (cause: unknown): TransactDataError =>
  invalid("publicData", "the ABI encoding of (uint8 action, PrivateSendData data)", cause);

export const decodeTransactData = (publicData: Hex): Result<PrivateSendData, TransactDataError> =>
  Result.try({
    try: () => decodeAbiParameters(TRANSACT_DATA_PARAMETERS, publicData),
    catch: notAbi,
  }).andThen(([action, data]) =>
    action === PRIVATE_SEND_ACTION
      ? checkData(data)
      : Result.err(invalid("action", `${PRIVATE_SEND_ACTION} for a private send, not ${action}`)),
  );

export type PrivateSendStatementParameters = ProofChain & {
  readonly data: PrivateSendData;
};

export const privateSendStatement = (
  parameters: PrivateSendStatementParameters,
): Result<TransferStatement, DigestFieldError> =>
  privateSendMemoHash({
    chainId: parameters.chainId,
    pool: parameters.pool,
    memos: [hexToBytes(parameters.data.memos[0]), hexToBytes(parameters.data.memos[1])],
  }).map((memoHash) => ({
    air: TRANSFER_AIR_ID,
    roots: parameters.data.roots.map(bare),
    nullifiers: parameters.data.nullifiers.map(bare),
    commitments: parameters.data.commitments.map(bare),
    asset: parameters.data.asset,
    fee: parameters.data.fee.toString(),
    memoHash: bare(memoHash),
  }));
