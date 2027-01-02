import {
  deriveAppKey as deriveAppKeyResult,
  signWithAppKey as signWithAppKeyResult,
} from "@ghostbags/crypto";
import type { AppKey, AppKeySignature } from "@ghostbags/crypto";
import type { InvalidAppKeyError } from "../errors/invalid-app-key-error.ts";
import type { InvalidAppKeyIndexError } from "../errors/invalid-app-key-index-error.ts";
import type { InvalidBagSeedError } from "../errors/invalid-bag-seed-error.ts";
import { throwOnErrorSync } from "../shell/throw-on-error.ts";

export type { AppKey, AppKeySignature };

export type DeriveAppKeyErrorType = InvalidBagSeedError | InvalidAppKeyIndexError;

export type SignWithAppKeyErrorType = InvalidAppKeyError;

export const deriveAppKey: (bagSeed: Uint8Array, index: number) => AppKey =
  throwOnErrorSync(deriveAppKeyResult);

export const signWithAppKey: (appKey: AppKey, message: Uint8Array) => AppKeySignature =
  throwOnErrorSync(signWithAppKeyResult);
