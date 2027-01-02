import { Result, TaggedError } from "better-result";
import { isAddress, isHash } from "viem";
import type { Address, Hash, Hex } from "viem";

export type BroadcastTransaction = {
  readonly hash: Hash;
  readonly transactionType: string;
  readonly contractName: string | null;
  readonly contractAddress: Address | null;
};

export type BroadcastReceipt = {
  readonly transactionHash: Hash;
  readonly status: Hex;
  readonly blockNumber: Hex;
  readonly from: Address;
};

export type Broadcast = {
  readonly chainId: number;
  readonly transactions: ReadonlyArray<BroadcastTransaction>;
  readonly receipts: ReadonlyArray<BroadcastReceipt>;
};

export class BroadcastJsonError extends TaggedError("BroadcastJsonError")<{
  message: string;
  cause: unknown;
}> {}

export class BroadcastShapeError extends TaggedError("BroadcastShapeError")<{
  path: string;
  message: string;
}> {}

export type BroadcastError = BroadcastJsonError | BroadcastShapeError;

const isObject = (value: unknown): value is object =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isQuantity = (value: unknown): value is Hex =>
  typeof value === "string" && /^0x[0-9a-f]+$/i.test(value);

const isTransactionHash = (value: unknown): value is Hash =>
  typeof value === "string" && isHash(value);

const isLooseAddress = (value: unknown): value is Address =>
  typeof value === "string" && isAddress(value, { strict: false });

const isNullableString = (value: unknown): value is string | null =>
  value === null || typeof value === "string";

const isNullableAddress = (value: unknown): value is Address | null =>
  value === null || isLooseAddress(value);

const isTransaction = (value: unknown): value is BroadcastTransaction =>
  isObject(value) &&
  "hash" in value &&
  isTransactionHash(value.hash) &&
  "transactionType" in value &&
  typeof value.transactionType === "string" &&
  "contractName" in value &&
  isNullableString(value.contractName) &&
  "contractAddress" in value &&
  isNullableAddress(value.contractAddress);

const isReceipt = (value: unknown): value is BroadcastReceipt =>
  isObject(value) &&
  "transactionHash" in value &&
  isTransactionHash(value.transactionHash) &&
  "status" in value &&
  isQuantity(value.status) &&
  "blockNumber" in value &&
  isQuantity(value.blockNumber) &&
  "from" in value &&
  isLooseAddress(value.from);

const shapeError = (path: string): BroadcastShapeError =>
  new BroadcastShapeError({
    path,
    message: `The Foundry broadcast log has a bad "${path}". Use the run-latest.json file that forge script --broadcast wrote.`,
  });

const parseItems = <T>(
  value: unknown,
  path: string,
  isItem: (item: unknown) => item is T,
): Result<ReadonlyArray<T>, BroadcastShapeError> => {
  if (!Array.isArray(value)) {
    return Result.err(shapeError(path));
  }
  const items: ReadonlyArray<unknown> = value;
  const badIndex = items.findIndex((item) => !isItem(item));
  return badIndex === -1
    ? Result.ok(items.filter(isItem))
    : Result.err(shapeError(`${path}[${badIndex}]`));
};

const checkBroadcast = (value: unknown): Result<Broadcast, BroadcastShapeError> =>
  Result.gen(function* () {
    if (!isObject(value)) {
      return Result.err(shapeError("$"));
    }
    const chainId = "chain" in value ? value.chain : undefined;
    if (typeof chainId !== "number" || !Number.isSafeInteger(chainId) || chainId <= 0) {
      return Result.err(shapeError("chain"));
    }
    const transactions = yield* parseItems(
      "transactions" in value ? value.transactions : undefined,
      "transactions",
      isTransaction,
    );
    const receipts = yield* parseItems(
      "receipts" in value ? value.receipts : undefined,
      "receipts",
      isReceipt,
    );
    return Result.ok({ chainId, transactions, receipts });
  });

type ParsedJson = { readonly value: unknown };

export const parseBroadcast = (json: string): Result<Broadcast, BroadcastError> =>
  Result.try({
    try: (): ParsedJson => ({ value: JSON.parse(json) }),
    catch: (cause) =>
      new BroadcastJsonError({
        message:
          "The Foundry broadcast log is not valid JSON. Use the run-latest.json file that forge script --broadcast wrote.",
        cause,
      }),
  }).andThen(({ value }) => checkBroadcast(value));
