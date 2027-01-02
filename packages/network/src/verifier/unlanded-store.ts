import { resultDigest } from "@ghostbags/crypto";
import { readFile, rename, rm, writeFile } from "node:fs/promises";
import { Result, TaggedError } from "better-result";
import type { CommitteeResult } from "./result.ts";
import type { NodeSignature } from "./signer.ts";
import { decodeFields, decodeNodeSignature, encodeFields, encodeNodeSignature } from "./wire.ts";

export class UnlandedStoreReadError extends TaggedError("UnlandedStoreReadError")<{
  file: string;
  message: string;
  cause: unknown;
}> {}

export class UnlandedStoreWriteError extends TaggedError("UnlandedStoreWriteError")<{
  file: string;
  message: string;
  cause: unknown;
}> {}

export type UnlandedStore = {
  readonly load: () => Promise<Result<CommitteeResult | undefined, UnlandedStoreReadError>>;
  readonly save: (result: CommitteeResult) => Promise<Result<void, UnlandedStoreWriteError>>;
  readonly clear: () => Promise<Result<void, UnlandedStoreWriteError>>;
};

export const memoryUnlandedStore = (): UnlandedStore => {
  let stored: CommitteeResult | undefined;
  return {
    load: () => Promise.resolve(Result.ok(stored)),
    save: (result) => {
      stored = result;
      return Promise.resolve(Result.ok());
    },
    clear: () => {
      stored = undefined;
      return Promise.resolve(Result.ok());
    },
  };
};

export const unlandedFileFor = (nonceFile: string): string => `${nonceFile}.unlanded`;

const toJson = (result: CommitteeResult): string =>
  `${JSON.stringify({
    fields: encodeFields(result.fields),
    digest: result.digest,
    signatures: result.signatures.map(encodeNodeSignature),
  })}\n`;

const isObject = (value: unknown): value is object => typeof value === "object" && value !== null;

const decodeSignatures = (value: unknown): ReadonlyArray<NodeSignature> | undefined => {
  if (!Array.isArray(value)) {
    return undefined;
  }
  const signatures = value.flatMap((item: unknown) => {
    const signature = decodeNodeSignature(item);
    return signature === undefined ? [] : [signature];
  });
  return signatures.length === value.length ? signatures : undefined;
};

const decodeStored = (value: unknown): CommitteeResult | undefined => {
  const fields = isObject(value) && "fields" in value ? decodeFields(value.fields) : undefined;
  const signatures =
    isObject(value) && "signatures" in value ? decodeSignatures(value.signatures) : undefined;
  const stored = isObject(value) && "digest" in value ? value.digest : undefined;
  if (fields === undefined || signatures === undefined) {
    return undefined;
  }
  const digest = resultDigest(fields);
  const sameDigest =
    digest.isOk() &&
    stored === digest.value &&
    signatures.every((signature) => signature.digest === digest.value);
  return sameDigest ? { fields, digest: digest.value, signatures } : undefined;
};

const readError = (file: string, cause: unknown): UnlandedStoreReadError =>
  new UnlandedStoreReadError({
    file,
    message: `The file ${file} with the signed result that has not landed cannot be read or has a bad format. Fix or restore it before the node starts.`,
    cause,
  });

const writeError = (file: string, cause: unknown): UnlandedStoreWriteError =>
  new UnlandedStoreWriteError({
    file,
    message: `The file ${file} with the signed result that has not landed cannot be written.`,
    cause,
  });

const isMissingFile = (cause: unknown): boolean =>
  isObject(cause) && "code" in cause && cause.code === "ENOENT";

const parseStored = (file: string, text: string): Result<CommitteeResult, UnlandedStoreReadError> =>
  Result.try({
    try: () => decodeStored(JSON.parse(text)),
    catch: (cause) => readError(file, cause),
  }).andThen((stored) =>
    stored === undefined
      ? Result.err(readError(file, "The file does not hold a signed result."))
      : Result.ok(stored),
  );

const readStored = async (
  file: string,
): Promise<Result<CommitteeResult | undefined, UnlandedStoreReadError>> => {
  const text = await Result.tryPromise({
    try: () => readFile(file, "utf8"),
    catch: (cause) => cause,
  });
  return text.match({
    ok: (value): Result<CommitteeResult | undefined, UnlandedStoreReadError> =>
      parseStored(file, value),
    err: (cause) =>
      isMissingFile(cause) ? Result.ok(undefined) : Result.err(readError(file, cause)),
  });
};

const writeStored = (
  file: string,
  result: CommitteeResult,
): Promise<Result<void, UnlandedStoreWriteError>> => {
  const next = `${file}.next`;
  return Result.tryPromise({
    try: async () => {
      await writeFile(next, toJson(result), { flush: true });
      await rename(next, file);
    },
    catch: (cause) => writeError(file, cause),
  });
};

const removeStored = (file: string): Promise<Result<void, UnlandedStoreWriteError>> =>
  Result.tryPromise({
    try: () => rm(file, { force: true }),
    catch: (cause) => writeError(file, cause),
  });

export const fileUnlandedStore = (file: string): UnlandedStore => ({
  load: () => readStored(file),
  save: (result) => writeStored(file, result),
  clear: () => removeStored(file),
});
