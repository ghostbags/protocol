import { Result } from "better-result";
import type { ContractSource } from "../indexer/config.ts";
import {
  DEFAULT_LOG_RANGE,
  DEFAULT_POLL_MS,
  isEnvSet,
  MAX_LOG_RANGE,
  MAX_POLL_MS,
  readContractSource,
} from "../indexer/config.ts";
import { readOptionalInteger } from "../shared/env.ts";
import type { Env, EnvError } from "../shared/env.ts";

export const DEFAULT_COMMIT_BATCH = 16;
export const MAX_COMMIT_BATCH = 64;
export const DEFAULT_LAND_TIMEOUT_MS = 60_000;
export const MAX_LAND_TIMEOUT_MS = 600_000;

export const VERIFIER_POOL_ENV = {
  poolAddress: "VERIFIER_POOL_ADDRESS",
  poolFromBlock: "VERIFIER_POOL_FROM_BLOCK",
  logRange: "VERIFIER_LOG_RANGE",
  pollMs: "VERIFIER_POLL_MS",
  commitBatch: "VERIFIER_COMMIT_BATCH",
  landTimeoutMs: "VERIFIER_LAND_TIMEOUT_MS",
} as const;

export type VerifierPoolConfig = {
  readonly pool: ContractSource;
  readonly logRange: number;
  readonly pollMs: number;
  readonly commitBatch: number;
  readonly landTimeoutMs: number;
};

const readPoolConfig = (env: Env): Result<VerifierPoolConfig, EnvError> =>
  Result.gen(function* () {
    const pool = yield* readContractSource(
      env,
      VERIFIER_POOL_ENV.poolAddress,
      VERIFIER_POOL_ENV.poolFromBlock,
    );
    const logRange = yield* readOptionalInteger(
      env,
      VERIFIER_POOL_ENV.logRange,
      1,
      MAX_LOG_RANGE,
      DEFAULT_LOG_RANGE,
    );
    const pollMs = yield* readOptionalInteger(
      env,
      VERIFIER_POOL_ENV.pollMs,
      1,
      MAX_POLL_MS,
      DEFAULT_POLL_MS,
    );
    const commitBatch = yield* readOptionalInteger(
      env,
      VERIFIER_POOL_ENV.commitBatch,
      1,
      MAX_COMMIT_BATCH,
      DEFAULT_COMMIT_BATCH,
    );
    const landTimeoutMs = yield* readOptionalInteger(
      env,
      VERIFIER_POOL_ENV.landTimeoutMs,
      1,
      MAX_LAND_TIMEOUT_MS,
      DEFAULT_LAND_TIMEOUT_MS,
    );
    return Result.ok({ pool, logRange, pollMs, commitBatch, landTimeoutMs });
  });

export const loadVerifierPoolConfig = (
  env: Env,
): Result<VerifierPoolConfig | undefined, EnvError> =>
  isEnvSet(env, VERIFIER_POOL_ENV.poolAddress) || isEnvSet(env, VERIFIER_POOL_ENV.poolFromBlock)
    ? readPoolConfig(env)
    : Result.ok(undefined);
