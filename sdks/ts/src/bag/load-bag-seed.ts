import { decryptBagSeed, parseEncryptedBagSeed } from "@ghostbags/crypto";
import type {
  InvalidEncryptedBagSeedError,
  InvalidPasswordError,
  WrongPasswordError,
} from "@ghostbags/crypto";
import { Result } from "better-result";
import { BagSeedNotFoundError } from "../errors/bag-seed-not-found-error.ts";
import type { BagSeedStorageError } from "../errors/bag-seed-storage-error.ts";
import { throwOnError } from "../shell/throw-on-error.ts";
import { DEFAULT_BAG_SEED_KEY, readStoredText } from "./bag-seed-storage.ts";
import type { BagSeedStorage } from "./bag-seed-storage.ts";

export type LoadBagSeedParameters = {
  readonly storage: BagSeedStorage;
  readonly password: string;
  readonly key?: string;
};

export type LoadBagSeedErrorType =
  | BagSeedNotFoundError
  | BagSeedStorageError
  | InvalidEncryptedBagSeedError
  | InvalidPasswordError
  | WrongPasswordError;

const found = (key: string, stored: string | undefined): Result<string, BagSeedNotFoundError> =>
  stored === undefined
    ? Result.err(
        new BagSeedNotFoundError({
          key,
          message: `No bag seed is stored at "${key}". Save the bag seed first, or restore the bag from its 24-word backup.`,
        }),
      )
    : Result.ok(stored);

const load = async (
  parameters: LoadBagSeedParameters,
): Promise<Result<Uint8Array, LoadBagSeedErrorType>> =>
  Result.gen(async function* () {
    const key = parameters.key ?? DEFAULT_BAG_SEED_KEY;
    const stored = yield* Result.await(readStoredText(parameters.storage, key));
    const text = yield* found(key, stored);
    const encrypted = yield* parseEncryptedBagSeed(text);
    return decryptBagSeed({ encrypted, password: parameters.password });
  });

export const loadBagSeed: (parameters: LoadBagSeedParameters) => Promise<Uint8Array> =
  throwOnError(load);
