import { Result } from "better-result";
import {
  EnvVarInvalidError,
  EnvVarMissingError,
  readHttpUrl,
  readOptionalInteger,
  readOptionalString,
  readString,
} from "../shared/env.ts";
import type { Env, EnvError } from "../shared/env.ts";
import type { ListenConfig } from "../shared/http.ts";
import { readListenConfig } from "../shared/http.ts";
import type { MonitorRules, MonitorTarget } from "./checks.ts";

export const MONITOR_ENV = {
  services: "MONITOR_SERVICES",
  pollMs: "MONITOR_POLL_MS",
  timeoutMs: "MONITOR_TIMEOUT_MS",
  failures: "MONITOR_FAILURES",
  minBalance: "MONITOR_MIN_BALANCE_WEI",
  webhookUrl: "MONITOR_WEBHOOK_URL",
  rpcUrl: "RPC_URL",
} as const;

export const DEFAULT_POLL_MS = 30_000;
export const MAX_POLL_MS = 3_600_000;
export const DEFAULT_TIMEOUT_MS = 5000;
export const MAX_TIMEOUT_MS = 60_000;
export const DEFAULT_FAILURES_TO_ALERT = 2;
export const MAX_FAILURES_TO_ALERT = 100;
export const DEFAULT_MIN_BALANCE_WEI = 10_000_000_000_000_000n;
export const MAX_SERVICES = 32;

export type MonitorSettings = {
  readonly targets: ReadonlyArray<MonitorTarget>;
  readonly pollMs: number;
  readonly timeoutMs: number;
  readonly rules: MonitorRules;
  readonly webhookUrl: string | undefined;
  readonly http: ListenConfig;
};

export type MonitorConfig = MonitorSettings & {
  readonly rpcUrl: string | undefined;
};

const invalid = (variable: string, expected: string): EnvVarInvalidError =>
  new EnvVarInvalidError({
    variable,
    expected,
    message: `The environment variable ${variable} must be ${expected}.`,
  });

const SERVICE_NAME = /^[a-z0-9][a-z0-9-]{0,31}$/;

const SERVICES_EXPECTED = `1 to ${MAX_SERVICES} entries name=URL split by commas, with unique names of lower-case letters, digits and "-", and http or https URLs`;

const isHttpUrl = (value: string): boolean => {
  const url = URL.parse(value);
  return url !== null && (url.protocol === "http:" || url.protocol === "https:");
};

const parseTarget = (entry: string): MonitorTarget | undefined => {
  const split = entry.indexOf("=");
  const name = entry.slice(0, split).trim();
  const url = entry.slice(split + 1).trim();
  return split > 0 && SERVICE_NAME.test(name) && isHttpUrl(url)
    ? { name, url: url.replace(/\/+$/, "") }
    : undefined;
};

const parseTargets = (value: string): ReadonlyArray<MonitorTarget> | undefined => {
  const targets = value.split(",").map(parseTarget);
  const found = targets.filter((target): target is MonitorTarget => target !== undefined);
  const names = new Set(found.map((target) => target.name));
  return found.length === targets.length &&
    names.size === found.length &&
    found.length <= MAX_SERVICES
    ? found
    : undefined;
};

const readTargets = (env: Env): Result<ReadonlyArray<MonitorTarget>, EnvError> =>
  readString(env, MONITOR_ENV.services).andThen((value) => {
    const targets = parseTargets(value);
    return targets === undefined
      ? Result.err(invalid(MONITOR_ENV.services, SERVICES_EXPECTED))
      : Result.ok(targets);
  });

const WEI = /^(?:0|[1-9][0-9]{0,77})$/;

const readMinBalance = (env: Env): Result<bigint | undefined, EnvError> => {
  const value = readOptionalString(env, MONITOR_ENV.minBalance, "");
  if (value === "") {
    return Result.ok(undefined);
  }
  return WEI.test(value)
    ? Result.ok(BigInt(value))
    : Result.err(invalid(MONITOR_ENV.minBalance, "a whole number of wei"));
};

const readOptionalUrl = (env: Env, name: string): Result<string | undefined, EnvError> =>
  readOptionalString(env, name, "") === "" ? Result.ok(undefined) : readHttpUrl(env, name);

const needsRpc = (): EnvVarMissingError =>
  new EnvVarMissingError({
    variable: MONITOR_ENV.rpcUrl,
    message: `Set the environment variable ${MONITOR_ENV.rpcUrl} to check the balance in ${MONITOR_ENV.minBalance}.`,
  });

const balanceRule = (
  rpcUrl: string | undefined,
  minBalance: bigint | undefined,
): Result<bigint | undefined, EnvError> => {
  if (rpcUrl === undefined) {
    return minBalance === undefined ? Result.ok(undefined) : Result.err(needsRpc());
  }
  return Result.ok(minBalance ?? DEFAULT_MIN_BALANCE_WEI);
};

export const loadMonitorConfig = (env: Env): Result<MonitorConfig, EnvError> =>
  Result.gen(function* () {
    const targets = yield* readTargets(env);
    const pollMs = yield* readOptionalInteger(
      env,
      MONITOR_ENV.pollMs,
      1,
      MAX_POLL_MS,
      DEFAULT_POLL_MS,
    );
    const timeoutMs = yield* readOptionalInteger(
      env,
      MONITOR_ENV.timeoutMs,
      1,
      MAX_TIMEOUT_MS,
      DEFAULT_TIMEOUT_MS,
    );
    const failuresToAlert = yield* readOptionalInteger(
      env,
      MONITOR_ENV.failures,
      1,
      MAX_FAILURES_TO_ALERT,
      DEFAULT_FAILURES_TO_ALERT,
    );
    const rpcUrl = yield* readOptionalUrl(env, MONITOR_ENV.rpcUrl);
    const minBalance = yield* balanceRule(rpcUrl, yield* readMinBalance(env));
    const webhookUrl = yield* readOptionalUrl(env, MONITOR_ENV.webhookUrl);
    const http = yield* readListenConfig(env);
    return Result.ok({
      targets,
      pollMs,
      timeoutMs,
      rules: { failuresToAlert, minBalance },
      rpcUrl,
      webhookUrl,
      http,
    });
  });
