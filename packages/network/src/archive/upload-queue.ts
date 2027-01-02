import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Result, TaggedError } from "better-result";
import type { Hex } from "viem";
import { isHex } from "viem";
import { decodePendingResult, encodePendingResult } from "../shared/pending-result.ts";
import type { WireProofUpload } from "./upload.ts";

export type QueuedUpload = {
  readonly proofHash: Hex;
  readonly upload: WireProofUpload;
};

export class UploadQueueError extends TaggedError("UploadQueueError")<{
  folder: string;
  message: string;
  cause: unknown;
}> {}

export type UploadQueue = {
  readonly add: (queued: QueuedUpload) => Promise<Result<void, UploadQueueError>>;
  readonly remove: (proofHash: Hex) => Promise<Result<void, UploadQueueError>>;
  readonly list: () => Promise<Result<ReadonlyArray<QueuedUpload>, UploadQueueError>>;
};

export const memoryUploadQueue = (): UploadQueue => {
  const queued = new Map<Hex, QueuedUpload>();
  return {
    add: (entry) => {
      queued.set(entry.proofHash, entry);
      return Promise.resolve(Result.ok());
    },
    remove: (proofHash) => {
      queued.delete(proofHash);
      return Promise.resolve(Result.ok());
    },
    list: () => Promise.resolve(Result.ok([...queued.values()])),
  };
};

export const uploadQueueFolderFor = (nonceFile: string): string => `${nonceFile}.archive`;

const FILE_SUFFIX = ".json";

const PROOF_HASH = /^0x[0-9a-f]{64}$/;

const queueError = (folder: string, action: string, cause: unknown): UploadQueueError =>
  new UploadQueueError({
    folder,
    message: `The node cannot ${action} the archive upload queue in ${folder}.`,
    cause,
  });

const isObject = (value: unknown): value is object => typeof value === "object" && value !== null;

const decodeQueued = (proofHash: Hex, value: unknown): QueuedUpload | undefined => {
  const proof = isObject(value) && "proof" in value ? value.proof : undefined;
  const result = isObject(value) && "result" in value ? value.result : undefined;
  if (typeof proof !== "string" || !isHex(proof, { strict: true })) {
    return undefined;
  }
  return decodePendingResult(result).match({
    ok: (pending) =>
      pending.fields.proofHash.toLowerCase() === proofHash
        ? { proofHash, upload: { proof, result: encodePendingResult(pending) } }
        : undefined,
    err: () => undefined,
  });
};

const queuedHashes = (names: ReadonlyArray<string>): ReadonlyArray<Hex> =>
  names.flatMap((name) => {
    const hash = name.endsWith(FILE_SUFFIX) ? name.slice(0, -FILE_SUFFIX.length) : "";
    return PROOF_HASH.test(hash) && isHex(hash) ? [hash] : [];
  });

const readQueued = async (folder: string, proofHash: Hex): Promise<QueuedUpload | undefined> =>
  (
    await Result.tryPromise(async () =>
      decodeQueued(
        proofHash,
        JSON.parse(await readFile(join(folder, `${proofHash}${FILE_SUFFIX}`), "utf8")),
      ),
    )
  ).unwrapOr(undefined);

const isMissing = (cause: unknown): boolean =>
  isObject(cause) && "code" in cause && cause.code === "ENOENT";

const listQueued = async (
  folder: string,
): Promise<Result<ReadonlyArray<QueuedUpload>, UploadQueueError>> => {
  const names = await Result.tryPromise({ try: () => readdir(folder), catch: (cause) => cause });
  if (names.isErr()) {
    return isMissing(names.error)
      ? Result.ok([])
      : Result.err(queueError(folder, "read", names.error));
  }
  const entries = await Promise.all(
    queuedHashes(names.value).map((proofHash) => readQueued(folder, proofHash)),
  );
  return Result.ok(entries.flatMap((entry) => (entry === undefined ? [] : [entry])));
};

const fileOf = (folder: string, proofHash: Hex): string =>
  join(folder, `${proofHash.toLowerCase()}${FILE_SUFFIX}`);

export const fileUploadQueue = (folder: string): UploadQueue => ({
  add: (queued) =>
    Result.tryPromise({
      try: async () => {
        const file = fileOf(folder, queued.proofHash);
        await mkdir(folder, { recursive: true });
        await writeFile(`${file}.next`, `${JSON.stringify(queued.upload)}\n`, { flush: true });
        await rename(`${file}.next`, file);
      },
      catch: (cause) => queueError(folder, "write", cause),
    }),
  remove: (proofHash) =>
    Result.tryPromise({
      try: () => rm(fileOf(folder, proofHash), { force: true }),
      catch: (cause) => queueError(folder, "write", cause),
    }),
  list: () => listQueued(folder),
});
