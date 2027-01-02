import { encryptBagSeed, formatEncryptedBagSeed } from "@ghostbags/crypto";
import type { InvalidBagSeedError, InvalidPasswordError } from "@ghostbags/crypto";
import { panic, Result } from "better-result";
import { BagSeedExistsError } from "../errors/bag-seed-exists-error.ts";
import type { BagSeedStorageError } from "../errors/bag-seed-storage-error.ts";
import { secureRandomBytes } from "../shell/defaults.ts";
import { throwOnError } from "../shell/throw-on-error.ts";
import { DEFAULT_BAG_SEED_KEY, readStoredText, writeStoredText } from "./bag-seed-storage.ts";
import type { BagSeedStorage } from "./bag-seed-storage.ts";

export type SaveBagSeedParameters = {
  readonly storage: BagSeedStorage;
  readonly seed: Uint8Array;
  readonly password: string;
  readonly key?: string;
  readonly overwrite?: boolean;
  readonly randomBytes?: (length: number) => Uint8Array;
};

export type SaveBagSeedErrorType =
  | BagSeedExistsError
  | BagSeedStorageError
  | InvalidBagSeedError
  | InvalidPasswordError;

const checkFree = (
  parameters: SaveBagSeedParameters,
  key: string,
  stored: string | undefined,
): Result<void, BagSeedExistsError> =>
  stored === undefined || parameters.overwrite === true
    ? Result.ok(undefined)
    : Result.err(
        new BagSeedExistsError({
          key,
          message: `A bag seed is already stored at "${key}". Use another key, or set overwrite to true only when the bag has a backup.`,
        }),
      );

const save = async (
  parameters: SaveBagSeedParameters,
): Promise<Result<void, SaveBagSeedErrorType>> =>
  Result.gen(async function* () {
    const key = parameters.key ?? DEFAULT_BAG_SEED_KEY;
    const stored = yield* Result.await(readStoredText(parameters.storage, key));
    yield* checkFree(parameters, key, stored);
    const encrypted = yield* Result.await(
      encryptBagSeed({
        seed: parameters.seed,
        password: parameters.password,
        randomBytes: parameters.randomBytes ?? secureRandomBytes,
      }).then((result) =>
        result.mapError((error): InvalidBagSeedError | InvalidPasswordError =>
          error._tag === "InvalidSeedStoreKdfError"
            ? panic("The default Argon2id costs were refused.", error)
            : error,
        ),
      ),
    );
    return writeStoredText(parameters.storage, key, formatEncryptedBagSeed(encrypted));
  });

export const saveBagSeed: (parameters: SaveBagSeedParameters) => Promise<void> = throwOnError(save);
