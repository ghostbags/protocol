import { Result, TaggedError } from "better-result";
import type { Address, Hex } from "viem";
import {
  BaseError,
  ContractFunctionRevertedError,
  createPublicClient,
  http,
  keccak256,
  parseAbi,
} from "viem";
import { ChainReadError } from "../indexer/log-follower.ts";
import type { ReadShieldError, ScreenedShield, ScreeningPoolReader, ShieldState } from "./pool.ts";
import { UnknownShieldError } from "./pool.ts";

export const SCREENING_POOL_ABI = parseAbi([
  "function shieldCount() view returns (uint256)",
  "function getShield(uint256 shieldId) view returns ((address depositor, uint40 queuedAt, uint8 status, uint16 protocolFeeBps, uint16 appFeeBps, address token, uint64 amount, uint32 asset, uint256 appId))",
  "function settings() view returns (address)",
  "function approve(uint256[] batch, bytes signature)",
  "function reject(uint256[] batch, bytes signature)",
  "error UnknownShield(uint256 shieldId)",
  "error EmptyBatch()",
  "error MixedBatch(uint256 shieldId)",
  "error WrongScreenerKey(bytes32 keyHash)",
  "error InvalidScreenerSignature()",
  "error ShieldNotQueued(uint256 shieldId, uint8 status)",
  "error TokenTransferFailed(address token)",
]);

export const SCREENING_SETTINGS_ABI = parseAbi([
  "function screeningSettings() view returns ((bytes32 screenerKeyHash, uint32 refundDelay, address protocolFeeRecipient))",
]);

const STATE_BY_CODE: ReadonlyArray<ShieldState | undefined> = [
  undefined,
  "waiting",
  "approved",
  "rejected",
  "refunded",
  "committed",
];

export const revertName = (cause: unknown): string | undefined => {
  const reverted =
    cause instanceof BaseError
      ? cause.walk((inner) => inner instanceof ContractFunctionRevertedError)
      : null;
  return reverted instanceof ContractFunctionRevertedError
    ? (reverted.data?.errorName ?? reverted.reason ?? "unknown")
    : undefined;
};

const readFailed = (message: string, cause: unknown): ChainReadError =>
  new ChainReadError({ message, cause });

const toScreenedShield = (
  id: bigint,
  raw: {
    readonly depositor: Address;
    readonly status: number;
    readonly token: Address;
    readonly appId: bigint;
  },
): Result<ScreenedShield, ChainReadError> => {
  const state = STATE_BY_CODE[raw.status];
  return state === undefined
    ? Result.err(
        readFailed(
          `Shield ${id} has the status ${raw.status}, which the screener does not know.`,
          undefined,
        ),
      )
    : Result.ok({ id, depositor: raw.depositor, token: raw.token, appId: raw.appId, state });
};

export const screeningPoolReader = (rpcUrl: string, pool: Address): ScreeningPoolReader => {
  const client = createPublicClient({ transport: http(rpcUrl) });
  const readShield = async (id: bigint): Promise<Result<ScreenedShield, ReadShieldError>> => {
    const read = await Result.tryPromise({
      try: () =>
        client.readContract({
          address: pool,
          abi: SCREENING_POOL_ABI,
          functionName: "getShield",
          args: [id],
        }),
      catch: (cause): ReadShieldError =>
        revertName(cause) === "UnknownShield"
          ? new UnknownShieldError({ shieldId: id, message: `Shield ${id} does not exist.` })
          : readFailed(`The screener cannot read shield ${id}.`, cause),
    });
    return read.andThen((raw) => toScreenedShield(id, raw));
  };
  return {
    shieldCount: () =>
      Result.tryPromise({
        try: () =>
          client.readContract({
            address: pool,
            abi: SCREENING_POOL_ABI,
            functionName: "shieldCount",
          }),
        catch: (cause) => readFailed("The screener cannot read the shield count.", cause),
      }),
    shield: readShield,
  };
};

export class ScreenerKeyMismatchError extends TaggedError("ScreenerKeyMismatchError")<{
  pool: Address;
  keyHash: Hex;
  poolKeyHash: Hex;
  message: string;
}> {}

export type PoolScreening = {
  readonly chainId: bigint;
  readonly screenerKeyHash: Hex;
};

export const readPoolScreening = (
  rpcUrl: string,
  pool: Address,
): Promise<Result<PoolScreening, ChainReadError>> => {
  const client = createPublicClient({ transport: http(rpcUrl) });
  return Result.tryPromise({
    try: async () => {
      const chainId = await client.getChainId();
      const settings = await client.readContract({
        address: pool,
        abi: SCREENING_POOL_ABI,
        functionName: "settings",
      });
      const screening = await client.readContract({
        address: settings,
        abi: SCREENING_SETTINGS_ABI,
        functionName: "screeningSettings",
      });
      return { chainId: BigInt(chainId), screenerKeyHash: screening.screenerKeyHash };
    },
    catch: (cause) =>
      readFailed(
        `The screener cannot read the chain id or the screening settings of ${pool}.`,
        cause,
      ),
  });
};

export const checkScreenerKey = (
  pool: Address,
  publicKey: Hex,
  screening: PoolScreening,
): Result<PoolScreening, ScreenerKeyMismatchError> => {
  const keyHash = keccak256(publicKey);
  return keyHash === screening.screenerKeyHash
    ? Result.ok(screening)
    : Result.err(
        new ScreenerKeyMismatchError({
          pool,
          keyHash,
          poolKeyHash: screening.screenerKeyHash,
          message: `The screener key hash ${keyHash} is not the key hash ${screening.screenerKeyHash} of the pool ${pool}. Use the screener key of this pool.`,
        }),
      );
};
