import { panic, Result } from "better-result";
import type { Address, LocalAccount } from "viem";
import { bytesToHex, getAddress, isAddress } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import {
  EnvVarInvalidError,
  readBytes,
  readHttpUrl,
  readHttpUrlList,
  readOptionalInteger,
  readString,
} from "../shared/env.ts";
import type { Env, EnvError } from "../shared/env.ts";
import { readListenConfig } from "../shared/http.ts";
import { DEFAULT_FEED_IDLE_MS } from "./feed-client.ts";
import type { FeedUrls, RelayerSettings } from "./start.ts";

export const RELAYER_FEED_COUNT = 2;
export const RELAYER_KEY_BYTES = 32;
export const DEFAULT_RETRY_MS = 1000;
export const MAX_RETRY_MS = 60_000;
export const MIN_FEED_IDLE_MS = 1000;
export const MAX_FEED_IDLE_MS = 600_000;

export const RELAYER_ENV = {
  key: "RELAYER_KEY",
  feedUrls: "RELAYER_FEED_URLS",
  pool: "RELAYER_POOL_ADDRESS",
  retryMs: "RELAYER_RETRY_MS",
  idleMs: "RELAYER_FEED_IDLE_MS",
  rpcUrl: "RPC_URL",
} as const;

export type RelayerConfig = RelayerSettings & {
  readonly account: LocalAccount;
  readonly rpcUrl: string;
};

const invalid = (variable: string, expected: string): EnvVarInvalidError =>
  new EnvVarInvalidError({
    variable,
    expected,
    message: `The environment variable ${variable} must be ${expected}.`,
  });

const KEY_EXPECTED = "a secp256k1 private key: 32 bytes as 0x and then hex";

const readAccount = (env: Env): Result<LocalAccount, EnvError> =>
  readBytes(env, RELAYER_ENV.key, RELAYER_KEY_BYTES).andThen((key) =>
    Result.try(() => privateKeyToAccount(bytesToHex(key))).mapError(() =>
      invalid(RELAYER_ENV.key, KEY_EXPECTED),
    ),
  );

const toFeedUrls = (urls: ReadonlyArray<string>): FeedUrls => {
  const [first, second] = urls;
  return first !== undefined && second !== undefined
    ? [first, second]
    : panic("The env reader returned fewer than 2 feed URLs.");
};

const readFeedUrls = (env: Env): Result<FeedUrls, EnvError> =>
  readHttpUrlList(env, RELAYER_ENV.feedUrls, RELAYER_FEED_COUNT).map(toFeedUrls);

const readPool = (env: Env): Result<Address, EnvError> =>
  readString(env, RELAYER_ENV.pool).andThen((value) =>
    isAddress(value, { strict: false })
      ? Result.ok(getAddress(value))
      : Result.err(invalid(RELAYER_ENV.pool, "an address as 0x and then 40 hex digits")),
  );

const readRetryMs = (env: Env): Result<number, EnvError> =>
  readOptionalInteger(env, RELAYER_ENV.retryMs, 1, MAX_RETRY_MS, DEFAULT_RETRY_MS);

const readIdleMs = (env: Env): Result<number, EnvError> =>
  readOptionalInteger(
    env,
    RELAYER_ENV.idleMs,
    MIN_FEED_IDLE_MS,
    MAX_FEED_IDLE_MS,
    DEFAULT_FEED_IDLE_MS,
  );

export const loadRelayerConfig = (env: Env): Result<RelayerConfig, EnvError> =>
  Result.gen(function* () {
    const account = yield* readAccount(env);
    const feedUrls = yield* readFeedUrls(env);
    const pool = yield* readPool(env);
    const rpcUrl = yield* readHttpUrl(env, RELAYER_ENV.rpcUrl);
    const retryMs = yield* readRetryMs(env);
    const idleMs = yield* readIdleMs(env);
    const http = yield* readListenConfig(env);
    return Result.ok({
      account,
      address: account.address,
      feedUrls,
      pool,
      rpcUrl,
      retryMs,
      idleMs,
      http,
    });
  });
