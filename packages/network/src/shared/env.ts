import { Result, TaggedError } from "better-result";
import { hexToBytes, isHex } from "viem";

export type Env = Readonly<Record<string, string | undefined>>;

export class EnvVarMissingError extends TaggedError("EnvVarMissingError")<{
  variable: string;
  message: string;
}> {}

export class EnvVarInvalidError extends TaggedError("EnvVarInvalidError")<{
  variable: string;
  expected: string;
  message: string;
}> {}

export type EnvError = EnvVarMissingError | EnvVarInvalidError;

const invalid = (name: string, expected: string): EnvVarInvalidError =>
  new EnvVarInvalidError({
    variable: name,
    expected,
    message: `The environment variable ${name} must be ${expected}.`,
  });

export const readString = (env: Env, name: string): Result<string, EnvVarMissingError> => {
  const value = env[name];
  return value === undefined || value === ""
    ? Result.err(
        new EnvVarMissingError({
          variable: name,
          message: `Set the environment variable ${name}.`,
        }),
      )
    : Result.ok(value);
};

export const readOptionalString = (env: Env, name: string, fallback: string): string => {
  const value = env[name];
  return value === undefined || value === "" ? fallback : value;
};

const parseWith = <T>(
  env: Env,
  name: string,
  expected: string,
  parse: (value: string) => T | undefined,
): Result<T, EnvError> =>
  readString(env, name).andThen((value) => {
    const parsed = parse(value);
    return parsed === undefined ? Result.err(invalid(name, expected)) : Result.ok(parsed);
  });

const DECIMAL_PATTERN = /^(?:0|[1-9][0-9]*)$/;

const integerIn = (value: string, min: number, max: number): number | undefined => {
  const parsed = DECIMAL_PATTERN.test(value) ? Number(value) : Number.NaN;
  return Number.isSafeInteger(parsed) && parsed >= min && parsed <= max ? parsed : undefined;
};

export const readInteger = (
  env: Env,
  name: string,
  min: number,
  max: number,
): Result<number, EnvError> =>
  parseWith(env, name, `a whole number from ${min} to ${max}`, (value) =>
    integerIn(value, min, max),
  );

export const readOptionalInteger = (
  env: Env,
  name: string,
  min: number,
  max: number,
  fallback: number,
): Result<number, EnvError> =>
  readOptionalString(env, name, "") === "" ? Result.ok(fallback) : readInteger(env, name, min, max);

export const MAX_PORT = 65_535;

export const readPort = (env: Env, name: string): Result<number, EnvError> =>
  readInteger(env, name, 0, MAX_PORT);

const httpUrl = (value: string): string | undefined => {
  const url = URL.parse(value);
  return url !== null && (url.protocol === "http:" || url.protocol === "https:")
    ? value
    : undefined;
};

export const readHttpUrl = (env: Env, name: string): Result<string, EnvError> =>
  parseWith(env, name, "an http or https URL", httpUrl);

export const bytesOfLength = (value: string, length: number): Uint8Array | undefined =>
  isHex(value, { strict: true }) && value.length === 2 + length * 2 ? hexToBytes(value) : undefined;

export const readBytes = (env: Env, name: string, length: number): Result<Uint8Array, EnvError> =>
  parseWith(env, name, `${length} bytes as 0x and then hex`, (value) =>
    bytesOfLength(value, length),
  );

const listOf = <T>(
  value: string,
  count: number,
  parseItem: (item: string) => T | undefined,
): ReadonlyArray<T> | undefined => {
  const items = value.split(",").map((item) => parseItem(item.trim()));
  return items.length === count && items.every((item): item is T => item !== undefined)
    ? items
    : undefined;
};

export const readBytesList = (
  env: Env,
  name: string,
  count: number,
  length: number,
): Result<ReadonlyArray<Uint8Array>, EnvError> =>
  parseWith(env, name, `${count} values of ${length} bytes each, split by commas`, (value) =>
    listOf(value, count, (item) => bytesOfLength(item, length)),
  );

export const readHttpUrlList = (
  env: Env,
  name: string,
  count: number,
): Result<ReadonlyArray<string>, EnvError> =>
  parseWith(env, name, `${count} http or https URLs, split by commas`, (value) =>
    listOf(value, count, httpUrl),
  );
