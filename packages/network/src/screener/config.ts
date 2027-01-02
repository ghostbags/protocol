import { Result } from "better-result";
import type { Address, LocalAccount } from "viem";
import { bytesToHex, getAddress, isAddress } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import {
  EnvVarInvalidError,
  readBytes,
  readHttpUrl,
  readOptionalInteger,
  readOptionalString,
  readString,
} from "../shared/env.ts";
import type { Env, EnvError } from "../shared/env.ts";
import type { ListenConfig } from "../shared/http.ts";
import { readListenConfig } from "../shared/http.ts";
import type { ScreenerKey } from "./signer.ts";
import { screenerKeyFromSeed } from "./signer.ts";

export const SCREENER_ENV = {
  key: "SCREENER_MLDSA_KEY",
  senderKey: "SCREENER_SENDER_KEY",
  pool: "SCREENER_POOL_ADDRESS",
  sanctionsUrl: "SCREENER_SANCTIONS_URL",
  denyList: "SCREENER_DENY_LIST",
  listRefreshMs: "SCREENER_LIST_REFRESH_MS",
  pollMs: "SCREENER_POLL_MS",
  maxBatch: "SCREENER_MAX_BATCH",
  rpcUrl: "RPC_URL",
} as const;

export const DEFAULT_SANCTIONS_URL =
  "https://sanctionslistservice.ofac.treas.gov/api/PublicationPreview/exports/SDN.XML";
export const DEFAULT_LIST_REFRESH_MS = 3_600_000;
export const DEFAULT_SCREENER_POLL_MS = 5000;
export const DEFAULT_MAX_BATCH = 50;
export const MAX_BATCH_LIMIT = 500;

const MIN_LIST_REFRESH_MS = 60_000;
const MAX_LIST_REFRESH_MS = 86_400_000;
const MAX_POLL_MS = 600_000;
const SEED_BYTES = 32;
const SENDER_KEY_BYTES = 32;

export type ScreenerConfig = {
  readonly key: ScreenerKey;
  readonly account: LocalAccount;
  readonly pool: Address;
  readonly rpcUrl: string;
  readonly sanctionsUrl: string;
  readonly denyList: ReadonlyArray<Address>;
  readonly listRefreshMs: number;
  readonly pollMs: number;
  readonly maxBatch: number;
  readonly http: ListenConfig;
};

const invalid = (variable: string, expected: string): EnvVarInvalidError =>
  new EnvVarInvalidError({
    variable,
    expected,
    message: `The environment variable ${variable} must be ${expected}.`,
  });

const ADDRESS_EXPECTED = "an address as 0x and then 40 hex digits";

const readKey = (env: Env): Result<ScreenerKey, EnvError> =>
  readBytes(env, SCREENER_ENV.key, SEED_BYTES).map(screenerKeyFromSeed);

const readAccount = (env: Env): Result<LocalAccount, EnvError> =>
  readBytes(env, SCREENER_ENV.senderKey, SENDER_KEY_BYTES).andThen((key) =>
    Result.try(() => privateKeyToAccount(bytesToHex(key))).mapError(() =>
      invalid(SCREENER_ENV.senderKey, "a secp256k1 private key: 32 bytes as 0x and then hex"),
    ),
  );

const toAddress = (value: string): Address | undefined =>
  isAddress(value, { strict: false }) ? getAddress(value) : undefined;

const readPool = (env: Env): Result<Address, EnvError> =>
  readString(env, SCREENER_ENV.pool).andThen((value) => {
    const pool = toAddress(value);
    return pool === undefined
      ? Result.err(invalid(SCREENER_ENV.pool, ADDRESS_EXPECTED))
      : Result.ok(pool);
  });

const readSanctionsUrl = (env: Env): Result<string, EnvError> =>
  readOptionalString(env, SCREENER_ENV.sanctionsUrl, "") === ""
    ? Result.ok(DEFAULT_SANCTIONS_URL)
    : readHttpUrl(env, SCREENER_ENV.sanctionsUrl);

const isDefined = <T>(value: T | undefined): value is T => value !== undefined;

const readDenyList = (env: Env): Result<ReadonlyArray<Address>, EnvError> => {
  const value = readOptionalString(env, SCREENER_ENV.denyList, "");
  if (value === "") {
    return Result.ok([]);
  }
  const addresses = value.split(",").map((item) => toAddress(item.trim()));
  return addresses.every(isDefined)
    ? Result.ok(addresses)
    : Result.err(invalid(SCREENER_ENV.denyList, `${ADDRESS_EXPECTED}, split by commas`));
};

export const loadScreenerConfig = (env: Env): Result<ScreenerConfig, EnvError> =>
  Result.gen(function* () {
    const key = yield* readKey(env);
    const account = yield* readAccount(env);
    const pool = yield* readPool(env);
    const rpcUrl = yield* readHttpUrl(env, SCREENER_ENV.rpcUrl);
    const sanctionsUrl = yield* readSanctionsUrl(env);
    const denyList = yield* readDenyList(env);
    const listRefreshMs = yield* readOptionalInteger(
      env,
      SCREENER_ENV.listRefreshMs,
      MIN_LIST_REFRESH_MS,
      MAX_LIST_REFRESH_MS,
      DEFAULT_LIST_REFRESH_MS,
    );
    const pollMs = yield* readOptionalInteger(
      env,
      SCREENER_ENV.pollMs,
      1,
      MAX_POLL_MS,
      DEFAULT_SCREENER_POLL_MS,
    );
    const maxBatch = yield* readOptionalInteger(
      env,
      SCREENER_ENV.maxBatch,
      1,
      MAX_BATCH_LIMIT,
      DEFAULT_MAX_BATCH,
    );
    const http = yield* readListenConfig(env);
    return Result.ok({
      key,
      account,
      pool,
      rpcUrl,
      sanctionsUrl,
      denyList,
      listRefreshMs,
      pollMs,
      maxBatch,
      http,
    });
  });
