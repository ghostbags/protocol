import {
  deriveAccountKey as deriveAccountKeyResult,
  signWithAccountKey as signWithAccountKeyResult,
} from "@ghostbags/crypto";
import type { AccountKey, AccountKeySignature } from "@ghostbags/crypto";
import type { InvalidAccountKeyError } from "../errors/invalid-account-key-error.ts";
import type { InvalidAccountKeyIndexError } from "../errors/invalid-account-key-index-error.ts";
import type { InvalidBagSeedError } from "../errors/invalid-bag-seed-error.ts";
import { throwOnErrorSync } from "../shell/throw-on-error.ts";

export type { AccountKey, AccountKeySignature };

export type DeriveAccountKeyErrorType = InvalidBagSeedError | InvalidAccountKeyIndexError;

export type SignWithAccountKeyErrorType = InvalidAccountKeyError;

export const deriveAccountKey: (bagSeed: Uint8Array, index: number) => AccountKey =
  throwOnErrorSync(deriveAccountKeyResult);

export const signWithAccountKey: (
  accountKey: AccountKey,
  message: Uint8Array,
) => AccountKeySignature = throwOnErrorSync(signWithAccountKeyResult);
