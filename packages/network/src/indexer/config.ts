import { Result } from "better-result";
import { getAddress, isAddress } from "viem";
import type { Address } from "viem";
import {
  readHttpUrl,
  readInteger,
  readOptionalInteger,
  readOptionalString,
  readString,
  EnvVarInvalidError,
} from "../shared/env.ts";
import type { Env, EnvError } from "../shared/env.ts";
import { readListenConfig } from "../shared/http.ts";
import type { ListenConfig } from "../shared/http.ts";

export const DEFAULT_LOG_RANGE = 100;
export const MAX_LOG_RANGE = 100_000;
export const DEFAULT_POLL_MS = 2000;
export const MAX_POLL_MS = 600_000;
export const DEFAULT_CONFIRMATIONS = 0;
export const MAX_CONFIRMATIONS = 1000;

export const INDEXER_ENV = {
  rpcUrl: "RPC_URL",
  directoryAddress: "INDEXER_DIRECTORY_ADDRESS",
  directoryFromBlock: "INDEXER_DIRECTORY_FROM_BLOCK",
  logRange: "INDEXER_LOG_RANGE",
  pollMs: "INDEXER_POLL_MS",
  poolAddress: "INDEXER_POOL_ADDRESS",
  poolFromBlock: "INDEXER_POOL_FROM_BLOCK",
  confirmations: "INDEXER_CONFIRMATIONS",
} as const;

export type ContractSource = {
  readonly address: Address;
  readonly fromBlock: bigint;
};

export type IndexerConfig = {
  readonly rpcUrl: string;
  readonly directory: ContractSource;
  readonly pool: ContractSource | undefined;
  readonly logRange: number;
  readonly pollIntervalMs: number;
  readonly confirmations: number;
  readonly http: ListenConfig;
};

export type IndexerConfigError = EnvError;

const readAddress = (env: Env, name: string): Result<Address, EnvError> =>
  readString(env, name).andThen((value) =>
    isAddress(value)
      ? Result.ok(getAddress(value))
      : Result.err(
          new EnvVarInvalidError({
            variable: name,
            expected:
              "a 20-byte address as 0x and hex, with a correct checksum if it has upper case",
            message: `The environment variable ${name} must be a 20-byte address as 0x and hex, with a correct checksum if it has upper case.`,
          }),
        ),
  );

const readBlock = (env: Env, name: string): Result<bigint, EnvError> =>
  readInteger(env, name, 0, Number.MAX_SAFE_INTEGER).map(BigInt);

export const readContractSource = (
  env: Env,
  addressName: string,
  fromBlockName: string,
): Result<ContractSource, EnvError> =>
  readAddress(env, addressName).andThen((address) =>
    readBlock(env, fromBlockName).map((fromBlock) => ({ address, fromBlock })),
  );

export const isEnvSet = (env: Env, name: string): boolean =>
  readOptionalString(env, name, "") !== "";

const readPoolSource = (env: Env): Result<ContractSource | undefined, EnvError> =>
  isEnvSet(env, INDEXER_ENV.poolAddress) || isEnvSet(env, INDEXER_ENV.poolFromBlock)
    ? readContractSource(env, INDEXER_ENV.poolAddress, INDEXER_ENV.poolFromBlock)
    : Result.ok(undefined);

export const loadIndexerConfig = (env: Env): Result<IndexerConfig, IndexerConfigError> =>
  Result.gen(function* () {
    const rpcUrl = yield* readHttpUrl(env, INDEXER_ENV.rpcUrl);
    const directory = yield* readContractSource(
      env,
      INDEXER_ENV.directoryAddress,
      INDEXER_ENV.directoryFromBlock,
    );
    const pool = yield* readPoolSource(env);
    const logRange = yield* readOptionalInteger(
      env,
      INDEXER_ENV.logRange,
      1,
      MAX_LOG_RANGE,
      DEFAULT_LOG_RANGE,
    );
    const pollIntervalMs = yield* readOptionalInteger(
      env,
      INDEXER_ENV.pollMs,
      1,
      MAX_POLL_MS,
      DEFAULT_POLL_MS,
    );
    const confirmations = yield* readOptionalInteger(
      env,
      INDEXER_ENV.confirmations,
      0,
      MAX_CONFIRMATIONS,
      DEFAULT_CONFIRMATIONS,
    );
    const http = yield* readListenConfig(env);
    return Result.ok({
      rpcUrl,
      directory,
      pool,
      logRange,
      pollIntervalMs,
      confirmations,
      http,
    });
  });
