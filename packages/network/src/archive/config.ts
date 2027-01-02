import { panic, Result } from "better-result";
import {
  EnvVarInvalidError,
  readBytesList,
  readHttpUrl,
  readOptionalInteger,
  readString,
} from "../shared/env.ts";
import type { Env, EnvError } from "../shared/env.ts";
import { readListenConfig } from "../shared/http.ts";
import type { ListenConfig } from "../shared/http.ts";
import type { Committee } from "../verifier/config.ts";
import { COMMITTEE_SIZE, ML_DSA_65_PUBLIC_KEY_BYTES } from "../verifier/config.ts";
import { DEFAULT_MAX_PROOF_BYTES } from "../verifier/verify-config.ts";
import { isEnvSet } from "../indexer/config.ts";

export const ARCHIVE_COPIES = 2;
export const MAX_ARCHIVE_PROOF_BYTES = 4 * 1024 * 1024;
export const DEFAULT_S3_TIMEOUT_MS = 10_000;
export const MAX_S3_TIMEOUT_MS = 120_000;

export const ARCHIVE_ENV = {
  committee: "ARCHIVE_COMMITTEE_PUBLIC_KEYS",
  maxProofBytes: "ARCHIVE_MAX_PROOF_BYTES",
  s3TimeoutMs: "ARCHIVE_S3_TIMEOUT_MS",
} as const;

export const copyEnv = (copy: number) =>
  ({
    dir: `ARCHIVE_COPY_${copy}_DIR`,
    s3Url: `ARCHIVE_COPY_${copy}_S3_URL`,
    s3Region: `ARCHIVE_COPY_${copy}_S3_REGION`,
    s3AccessKeyId: `ARCHIVE_COPY_${copy}_S3_ACCESS_KEY_ID`,
    s3SecretAccessKey: `ARCHIVE_COPY_${copy}_S3_SECRET_ACCESS_KEY`,
    publicUrl: `ARCHIVE_COPY_${copy}_PUBLIC_URL`,
  }) as const;

export type CopyLocation =
  | { readonly status: "directory"; readonly directory: string }
  | {
      readonly status: "s3";
      readonly url: string;
      readonly region: string;
      readonly accessKeyId: string;
      readonly secretAccessKey: string;
    };

export type CopyConfig = {
  readonly location: CopyLocation;
  readonly publicUrl: string | undefined;
};

export type ArchiveConfig = {
  readonly committee: Committee;
  readonly copies: readonly [CopyConfig, CopyConfig];
  readonly maxProofBytes: number;
  readonly s3TimeoutMs: number;
  readonly http: ListenConfig;
};

export type ArchiveConfigError = EnvError;

const toCommittee = (keys: ReadonlyArray<Uint8Array>): Committee => {
  const [first, second, third] = keys;
  return first !== undefined && second !== undefined && third !== undefined
    ? [first, second, third]
    : panic("The env reader returned fewer than 3 committee keys.");
};

const readCommittee = (env: Env): Result<Committee, EnvError> =>
  readBytesList(env, ARCHIVE_ENV.committee, COMMITTEE_SIZE, ML_DSA_65_PUBLIC_KEY_BYTES).map(
    toCommittee,
  );

const readS3 = (env: Env, copy: number): Result<CopyLocation, EnvError> =>
  Result.gen(function* () {
    const names = copyEnv(copy);
    const url = yield* readHttpUrl(env, names.s3Url);
    const region = yield* readString(env, names.s3Region);
    const accessKeyId = yield* readString(env, names.s3AccessKeyId);
    const secretAccessKey = yield* readString(env, names.s3SecretAccessKey);
    return Result.ok({ status: "s3", url, region, accessKeyId, secretAccessKey } as const);
  });

const oneLocation = (copy: number): EnvVarInvalidError => {
  const names = copyEnv(copy);
  return new EnvVarInvalidError({
    variable: names.dir,
    expected: `set, or ${names.s3Url} set, but not both`,
    message: `Set exactly one of ${names.dir} and ${names.s3Url} for archive copy ${copy}.`,
  });
};

const readLocation = (env: Env, copy: number): Result<CopyLocation, EnvError> => {
  const names = copyEnv(copy);
  const hasDir = isEnvSet(env, names.dir);
  if (hasDir === isEnvSet(env, names.s3Url)) {
    return Result.err(oneLocation(copy));
  }
  return hasDir
    ? readString(env, names.dir).map((directory) => ({ status: "directory", directory }) as const)
    : readS3(env, copy);
};

const readPublicUrl = (env: Env, copy: number): Result<string | undefined, EnvError> => {
  const name = copyEnv(copy).publicUrl;
  return isEnvSet(env, name) ? readHttpUrl(env, name) : Result.ok(undefined);
};

const readCopy = (env: Env, copy: number): Result<CopyConfig, EnvError> =>
  readLocation(env, copy).andThen((location) =>
    readPublicUrl(env, copy).map((publicUrl) => ({ location, publicUrl })),
  );

export const loadArchiveConfig = (env: Env): Result<ArchiveConfig, ArchiveConfigError> =>
  Result.gen(function* () {
    const committee = yield* readCommittee(env);
    const first = yield* readCopy(env, 1);
    const second = yield* readCopy(env, 2);
    const maxProofBytes = yield* readOptionalInteger(
      env,
      ARCHIVE_ENV.maxProofBytes,
      1,
      MAX_ARCHIVE_PROOF_BYTES,
      DEFAULT_MAX_PROOF_BYTES,
    );
    const s3TimeoutMs = yield* readOptionalInteger(
      env,
      ARCHIVE_ENV.s3TimeoutMs,
      1,
      MAX_S3_TIMEOUT_MS,
      DEFAULT_S3_TIMEOUT_MS,
    );
    const http = yield* readListenConfig(env);
    return Result.ok({
      committee,
      copies: [first, second] as const,
      maxProofBytes,
      s3TimeoutMs,
      http,
    });
  });
