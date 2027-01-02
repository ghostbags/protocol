import { readFile, rename, writeFile } from "node:fs/promises";
import { Result, TaggedError } from "better-result";
import type { Hex } from "viem";
import { isHex } from "viem";

export type SignedNonce = {
  readonly nonce: bigint;
  readonly digest: Hex;
  readonly signature: Hex;
};

export class NonceStoreReadError extends TaggedError("NonceStoreReadError")<{
  file: string;
  message: string;
  cause: unknown;
}> {}

export class NonceStoreWriteError extends TaggedError("NonceStoreWriteError")<{
  file: string;
  message: string;
  cause: unknown;
}> {}

export type NonceStore = {
  readonly load: () => Promise<Result<SignedNonce | undefined, NonceStoreReadError>>;
  readonly save: (signed: SignedNonce) => Promise<Result<void, NonceStoreWriteError>>;
};

export const memoryNonceStore = (): NonceStore => {
  let stored: SignedNonce | undefined;
  return {
    load: () => Promise.resolve(Result.ok(stored)),
    save: (signed) => {
      stored = signed;
      return Promise.resolve(Result.ok());
    },
  };
};

type StoredJson = {
  readonly nonce: string;
  readonly digest: Hex;
  readonly signature: Hex;
};

const DECIMAL_PATTERN = /^(?:0|[1-9][0-9]*)$/;

const isStoredJson = (value: unknown): value is StoredJson =>
  typeof value === "object" &&
  value !== null &&
  "nonce" in value &&
  typeof value.nonce === "string" &&
  DECIMAL_PATTERN.test(value.nonce) &&
  "digest" in value &&
  typeof value.digest === "string" &&
  isHex(value.digest, { strict: true }) &&
  "signature" in value &&
  typeof value.signature === "string" &&
  isHex(value.signature, { strict: true });

const toJson = (signed: SignedNonce): string =>
  `${JSON.stringify({ nonce: signed.nonce.toString(), digest: signed.digest, signature: signed.signature })}\n`;

const isMissingFile = (cause: unknown): boolean =>
  typeof cause === "object" && cause !== null && "code" in cause && cause.code === "ENOENT";

const readError = (file: string, cause: unknown): NonceStoreReadError =>
  new NonceStoreReadError({
    file,
    message: `The nonce file ${file} cannot be read or has a bad format. Fix or restore it before the node starts.`,
    cause,
  });

const storedJson = (text: string): StoredJson | undefined => {
  const value: unknown = JSON.parse(text);
  return isStoredJson(value) ? value : undefined;
};

const parseStored = (file: string, text: string): Result<SignedNonce, NonceStoreReadError> =>
  Result.try({
    try: () => storedJson(text),
    catch: (cause) => readError(file, cause),
  }).andThen((value) =>
    value === undefined
      ? Result.err(readError(file, "The nonce file does not have nonce, digest and signature."))
      : Result.ok({ nonce: BigInt(value.nonce), digest: value.digest, signature: value.signature }),
  );

const readStored = async (
  file: string,
): Promise<Result<SignedNonce | undefined, NonceStoreReadError>> => {
  const text = await Result.tryPromise({
    try: () => readFile(file, "utf8"),
    catch: (cause) => cause,
  });
  return text.match({
    ok: (value): Result<SignedNonce | undefined, NonceStoreReadError> => parseStored(file, value),
    err: (cause) =>
      isMissingFile(cause) ? Result.ok(undefined) : Result.err(readError(file, cause)),
  });
};

const writeStored = async (
  file: string,
  signed: SignedNonce,
): Promise<Result<void, NonceStoreWriteError>> => {
  const next = `${file}.next`;
  return Result.tryPromise({
    try: async () => {
      await writeFile(next, toJson(signed), { flush: true });
      await rename(next, file);
    },
    catch: (cause) =>
      new NonceStoreWriteError({
        file,
        message: `The nonce file ${file} cannot be written, so the node does not sign.`,
        cause,
      }),
  });
};

export const fileNonceStore = (file: string): NonceStore => ({
  load: () => readStored(file),
  save: (signed) => writeStored(file, signed),
});
