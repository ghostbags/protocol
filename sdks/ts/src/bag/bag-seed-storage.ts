import { Result } from "better-result";
import { BagSeedStorageError } from "../errors/bag-seed-storage-error.ts";

export const DEFAULT_BAG_SEED_KEY = "ghostbags.bag-seed";

export type BagSeedStorage = {
  readonly getItem: (key: string) => string | null | undefined | Promise<string | null | undefined>;
  readonly setItem: (key: string, value: string) => void | Promise<void>;
};

const storageError = (key: string, operation: "read" | "write", cause: unknown) =>
  new BagSeedStorageError({
    key,
    operation,
    message: `The storage adapter failed to ${operation} "${key}". Check the storage, then try again.`,
    cause,
  });

export const readStoredText = async (
  storage: BagSeedStorage,
  key: string,
): Promise<Result<string | undefined, BagSeedStorageError>> =>
  (
    await Result.tryPromise({
      try: async () => storage.getItem(key),
      catch: (cause) => storageError(key, "read", cause),
    })
  ).map((text) => text ?? undefined);

export const writeStoredText = async (
  storage: BagSeedStorage,
  key: string,
  text: string,
): Promise<Result<void, BagSeedStorageError>> =>
  (
    await Result.tryPromise({
      try: async () => storage.setItem(key, text),
      catch: (cause) => storageError(key, "write", cause),
    })
  ).map(() => undefined);
