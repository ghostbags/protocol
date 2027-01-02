import { Result } from "better-result";
import type { Address } from "../chains/types.ts";
import type { GhostClientData } from "../client/create-ghost-client.ts";
import { toPublicClient } from "../client/viem-clients.ts";
import { ghostPoolAbi } from "../contracts/ghost-pool-abi.ts";
import { ghostPoolContract } from "../contracts/ghost-pool-address.ts";
import type { ContractNotDeployedError } from "../errors/contract-not-deployed-error.ts";
import { toChainError } from "../errors/to-chain-error.ts";
import type { ChainError } from "../errors/to-chain-error.ts";
import { blockRanges, readInRanges } from "../pool/block-ranges.ts";
import type { BlockRange } from "../pool/block-ranges.ts";
import { throwOnError } from "../shell/throw-on-error.ts";

export type GetAppEarningsParameters = {
  readonly appId: number;
  readonly fromBlock?: bigint;
  readonly toBlock?: bigint;
};

export type TokenEarnings = {
  readonly token: Address;
  readonly amount: bigint;
};

export type GetAppEarningsReturnType = {
  readonly appId: number;
  readonly fromBlock: bigint;
  readonly toBlock: bigint;
  readonly earnings: ReadonlyArray<TokenEarnings>;
};

export type GetAppEarningsErrorType = ChainError | ContractNotDeployedError;

const feeReader =
  (client: GhostClientData, pool: Address, appId: number) =>
  async (range: BlockRange): Promise<ReadonlyArray<TokenEarnings>> =>
    (
      await toPublicClient(client).getContractEvents({
        address: pool,
        abi: ghostPoolAbi,
        eventName: "AppFeePaid",
        args: { appId: BigInt(appId) },
        strict: true,
        ...range,
      })
    ).map((log) => ({ token: log.args.token, amount: log.args.amount }));

const sumByToken = (fees: ReadonlyArray<TokenEarnings>): ReadonlyArray<TokenEarnings> => {
  const totals = new Map<string, TokenEarnings>();
  for (const fee of fees) {
    const key = fee.token.toLowerCase();
    totals.set(key, { token: fee.token, amount: (totals.get(key)?.amount ?? 0n) + fee.amount });
  }
  return [...totals.entries()].toSorted(([a], [b]) => (a < b ? -1 : 1)).map(([, total]) => total);
};

const latestBlock = (client: GhostClientData): Promise<Result<bigint, ChainError>> =>
  Result.tryPromise({ try: () => toPublicClient(client).getBlockNumber(), catch: toChainError });

const readFees = (
  client: GhostClientData,
  pool: Address,
  appId: number,
  range: BlockRange,
): Promise<Result<ReadonlyArray<TokenEarnings>, ChainError>> =>
  Result.tryPromise({
    try: () =>
      readInRanges(feeReader(client, pool, appId), blockRanges(range.fromBlock, range.toBlock)),
    catch: toChainError,
  });

const get = async (
  client: GhostClientData,
  parameters: GetAppEarningsParameters,
): Promise<Result<GetAppEarningsReturnType, GetAppEarningsErrorType>> =>
  Result.gen(async function* () {
    const pool = yield* ghostPoolContract(client);
    const fromBlock = parameters.fromBlock ?? BigInt(pool.blockCreated ?? 0);
    const toBlock = parameters.toBlock ?? (yield* Result.await(latestBlock(client)));
    const fees = yield* Result.await(
      readFees(client, pool.address, parameters.appId, { fromBlock, toBlock }),
    );
    return Result.ok({ appId: parameters.appId, fromBlock, toBlock, earnings: sumByToken(fees) });
  });

export const getAppEarnings: (
  client: GhostClientData,
  parameters: GetAppEarningsParameters,
) => Promise<GetAppEarningsReturnType> = throwOnError(get);
