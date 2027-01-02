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
import { U128_LIMIT } from "./air-proof.ts";
import { privateSendMemoHash, TRANSFER_AIR_ID } from "./transfer.ts";
import type { TransferStatement } from "./transfer.ts";
import { UNSHIELD_AIR_ID, unshieldMemoHash } from "./unshield.ts";
import type { UnshieldStatement } from "./unshield.ts";
import type { DigestFieldError, ProofChain } from "../digest/result-digest.ts";
import { isDigest } from "../field/digest.ts";
import type { Hex } from "../vectors/file.ts";

export const PRIVATE_SEND_ACTION = 0;

export const UNSHIELD_ACTION = 1;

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

const U16_LIMIT = 2 ** 16;

const U256_LIMIT = 2n ** 256n;

export type UnshieldData = {
  readonly root: Hex;
  readonly nullifier: Hex;
  readonly amount: bigint;
  readonly fee: bigint;
  readonly token: Address;
  readonly asset: number;
  readonly changeCommitment: Hex;
  readonly recipient: Address;
  readonly appId: bigint;
  readonly maxAppFeeBps: number;
  readonly memoHash: Hex;
  readonly changeMemo: Hex;
};

export const UNSHIELD_DATA_PARAMETERS = [
  { name: "action", type: "uint8" },
  {
    name: "data",
    type: "tuple",
    components: [
      { name: "root", type: "bytes" },
      { name: "nullifier", type: "bytes" },
      { name: "amount", type: "uint256" },
      { name: "fee", type: "uint256" },
      { name: "token", type: "address" },
      { name: "asset", type: "uint32" },
      { name: "changeCommitment", type: "bytes" },
      { name: "recipient", type: "address" },
      { name: "appId", type: "uint256" },
      { name: "maxAppFeeBps", type: "uint16" },
      { name: "memoHash", type: "bytes32" },
      { name: "changeMemo", type: "bytes" },
    ],
  },
] as const;

const ACTION_PARAMETERS = [{ name: "action", type: "uint8" }] as const;

export type TransactAction = "privateSend" | "unshield";

const checkDigest = (field: string, value: string): Result<Hex, TransactDataError> =>
  isDigest(value) ? Result.ok(prefixed(value)) : Result.err(invalid(field, "a digest of 48 bytes"));

const checkAmount = (field: string, value: bigint): Result<bigint, TransactDataError> =>
  value >= 0n && value < U128_LIMIT
    ? Result.ok(value)
    : Result.err(invalid(field, "an amount from 0 to 2^128 - 1 base units"));

const checkAppId = (appId: bigint): Result<bigint, TransactDataError> =>
  appId >= 0n && appId < U256_LIMIT
    ? Result.ok(appId)
    : Result.err(invalid("appId", "an App ID from 0 to 2^256 - 1"));

const checkMaxAppFeeBps = (value: number): Result<number, TransactDataError> =>
  Number.isInteger(value) && value >= 0 && value < U16_LIMIT
    ? Result.ok(value)
    : Result.err(invalid("maxAppFeeBps", "a whole number of basis points from 0 to 65535"));

const checkChangeCommitment = (value: string | null): Result<Hex, TransactDataError> =>
  value === null || value === "" ? Result.ok("0x") : checkDigest("changeCommitment", value);

const checkBytes = (field: string, value: Hex): Result<Hex, TransactDataError> =>
  isHex(value, { strict: true }) && value.length % 2 === 0
    ? Result.ok(prefixed(bare(value)))
    : Result.err(invalid(field, "bytes as 0x and then hex"));

const checkChangeMemo = (changeCommitment: Hex, changeMemo: Hex): Result<Hex, TransactDataError> =>
  checkBytes("changeMemo", changeMemo).andThen((memo) =>
    (changeCommitment === "0x") === (memo === "0x")
      ? Result.ok(memo)
      : Result.err(
          invalid("changeMemo", "the memo of the change note, and empty when there is no change"),
        ),
  );

const RECIPIENT_WORD = /^0{24}[0-9a-f]{40}$/;

const addressOfWord = (word: string): Result<Address, TransactDataError> =>
  RECIPIENT_WORD.test(word)
    ? Result.ok(getAddress(`0x${word.slice(24)}`))
    : Result.err(invalid("recipient", "an EVM address left-padded to 32 bytes"));

const checkRecipient = (recipient: string): Result<Address, TransactDataError> =>
  isAddress(recipient, { strict: false })
    ? Result.ok(getAddress(recipient))
    : Result.err(invalid("recipient", "a 20-byte address"));

const checkUnshield = (data: UnshieldData): Result<UnshieldData, TransactDataError> =>
  Result.gen(function* () {
    const root = yield* checkDigest("root", bare(data.root));
    const nullifier = yield* checkDigest("nullifier", bare(data.nullifier));
    const amount = yield* checkAmount("amount", data.amount);
    const fee = yield* checkAmount("fee", data.fee);
    const token = yield* checkToken(data.token);
    const asset = yield* checkAsset(data.asset);
    const changeCommitment = yield* checkChangeCommitment(bare(data.changeCommitment));
    const recipient = yield* checkRecipient(data.recipient);
    const appId = yield* checkAppId(data.appId);
    const maxAppFeeBps = yield* checkMaxAppFeeBps(data.maxAppFeeBps);
    const memoHash = yield* checkMemoHash(bare(data.memoHash));
    const changeMemo = yield* checkChangeMemo(changeCommitment, data.changeMemo);
    return Result.ok({
      root,
      nullifier,
      amount,
      fee,
      token,
      asset,
      changeCommitment,
      recipient,
      appId,
      maxAppFeeBps,
      memoHash,
      changeMemo,
    });
  });

export type UnshieldDataParameters = {
  readonly statement: UnshieldStatement;
  readonly token: string;
  readonly appId: bigint;
  readonly maxAppFeeBps: number;
  readonly changeMemo: Hex;
};

export const unshieldData = (
  parameters: UnshieldDataParameters,
): Result<UnshieldData, TransactDataError> =>
  Result.gen(function* () {
    const recipient = yield* addressOfWord(parameters.statement.recipient);
    const token = yield* checkToken(parameters.token);
    const changeCommitment = parameters.statement.changeCommitment;
    return checkUnshield({
      root: prefixed(parameters.statement.root),
      nullifier: prefixed(parameters.statement.nullifier),
      amount: BigInt(parameters.statement.amount),
      fee: BigInt(parameters.statement.fee),
      token,
      asset: parameters.statement.asset,
      changeCommitment: changeCommitment === null ? "0x" : prefixed(changeCommitment),
      recipient,
      appId: parameters.appId,
      maxAppFeeBps: parameters.maxAppFeeBps,
      memoHash: prefixed(parameters.statement.memoHash),
      changeMemo: parameters.changeMemo,
    });
  });

export const encodeUnshieldData = (data: UnshieldData): Result<Hex, TransactDataError> =>
  checkUnshield(data).map((checked) =>
    encodeAbiParameters(UNSHIELD_DATA_PARAMETERS, [UNSHIELD_ACTION, checked]),
  );

const notUnshieldAbi = (cause: unknown): TransactDataError =>
  invalid("publicData", "the ABI encoding of (uint8 action, UnshieldData data)", cause);

export const decodeUnshieldData = (publicData: Hex): Result<UnshieldData, TransactDataError> =>
  transactAction(publicData)
    .andThen((action) =>
      action === "unshield"
        ? Result.ok(action)
        : Result.err(invalid("action", `${UNSHIELD_ACTION} for an unshield, not ${action}`)),
    )
    .andThen(() =>
      Result.try({
        try: () => decodeAbiParameters(UNSHIELD_DATA_PARAMETERS, publicData),
        catch: notUnshieldAbi,
      }),
    )
    .andThen(([, data]) => checkUnshield(data));

export const transactAction = (publicData: Hex): Result<TransactAction, TransactDataError> =>
  Result.try({
    try: () => decodeAbiParameters(ACTION_PARAMETERS, publicData),
    catch: (cause) =>
      invalid("publicData", "an ABI encoding that starts with the action word", cause),
  }).andThen(([action]): Result<TransactAction, TransactDataError> => {
    switch (action) {
      case PRIVATE_SEND_ACTION:
        return Result.ok("privateSend");
      case UNSHIELD_ACTION:
        return Result.ok("unshield");
      default:
        return Result.err(invalid("action", `${PRIVATE_SEND_ACTION} or ${UNSHIELD_ACTION}`));
    }
  });

export type UnshieldStatementParameters = ProofChain & {
  readonly data: UnshieldData;
};

export const unshieldStatement = (
  parameters: UnshieldStatementParameters,
): Result<UnshieldStatement, DigestFieldError> =>
  unshieldMemoHash({
    chainId: parameters.chainId,
    pool: parameters.pool,
    appId: parameters.data.appId,
    maxAppFeeBps: parameters.data.maxAppFeeBps,
    token: parameters.data.token,
    changeMemo: hexToBytes(parameters.data.changeMemo),
  }).map((memoHash) => ({
    air: UNSHIELD_AIR_ID,
    root: bare(parameters.data.root),
    nullifier: bare(parameters.data.nullifier),
    amount: parameters.data.amount.toString(),
    fee: parameters.data.fee.toString(),
    asset: parameters.data.asset,
    changeCommitment:
      parameters.data.changeCommitment === "0x" ? null : bare(parameters.data.changeCommitment),
    recipient: bare(parameters.data.recipient).padStart(64, "0"),
    memoHash: bare(memoHash),
    call: null,
  }));
