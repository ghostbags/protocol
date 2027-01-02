import { Result } from "better-result";
import { readOptionalInteger } from "../shared/env.ts";
import type { Env, EnvError } from "../shared/env.ts";

export const VERIFY_ENV = {
  networkFee: "VERIFIER_NETWORK_FEE",
  maxProofBytes: "VERIFIER_MAX_PROOF_BYTES",
  rateLimit: "VERIFIER_RATE_LIMIT",
  rateWindowMs: "VERIFIER_RATE_WINDOW_MS",
  waitMs: "VERIFIER_VERIFY_WAIT_MS",
} as const;

export const DEFAULT_NETWORK_FEE = 2000;
export const DEFAULT_MAX_PROOF_BYTES = 262_144;
export const DEFAULT_RATE_LIMIT = 20;
export const DEFAULT_RATE_WINDOW_MS = 60_000;
export const DEFAULT_VERIFY_WAIT_MS = 10_000;

export type VerifyConfig = {
  readonly networkFee: bigint;
  readonly maxProofBytes: number;
  readonly rateLimit: number;
  readonly rateWindowMs: number;
  readonly waitMs: number;
};

export const loadVerifyConfig = (env: Env): Result<VerifyConfig, EnvError> =>
  Result.gen(function* () {
    const networkFee = yield* readOptionalInteger(
      env,
      VERIFY_ENV.networkFee,
      0,
      Number.MAX_SAFE_INTEGER,
      DEFAULT_NETWORK_FEE,
    );
    const maxProofBytes = yield* readOptionalInteger(
      env,
      VERIFY_ENV.maxProofBytes,
      1,
      16_777_216,
      DEFAULT_MAX_PROOF_BYTES,
    );
    const rateLimit = yield* readOptionalInteger(
      env,
      VERIFY_ENV.rateLimit,
      1,
      1_000_000,
      DEFAULT_RATE_LIMIT,
    );
    const rateWindowMs = yield* readOptionalInteger(
      env,
      VERIFY_ENV.rateWindowMs,
      1,
      86_400_000,
      DEFAULT_RATE_WINDOW_MS,
    );
    const waitMs = yield* readOptionalInteger(
      env,
      VERIFY_ENV.waitMs,
      0,
      60_000,
      DEFAULT_VERIFY_WAIT_MS,
    );
    return Result.ok({
      networkFee: BigInt(networkFee),
      maxProofBytes,
      rateLimit,
      rateWindowMs,
      waitMs,
    });
  });
