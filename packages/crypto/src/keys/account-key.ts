import { Result, TaggedError } from "better-result";
import { keccak256 } from "viem";
import type { Hex } from "../vectors/file.ts";
import {
  bagKeySeed,
  checkBagSeed,
  isKeyIndex,
  keyPairFromSeed,
  MAX_APP_KEY_INDEX,
} from "./app-key.ts";
import type { InvalidBagSeedError } from "./app-key.ts";
import { ML_DSA_65_SIGNER } from "./ml-dsa-65.ts";

export const MAX_ACCOUNT_KEY_INDEX = MAX_APP_KEY_INDEX;

export const accountKeyLabel = (index: number): string => `ghostbags/account/mldsa/${index}`;

export type AccountKey = {
  readonly index: number;
  readonly seed: Uint8Array;
  readonly publicKey: Uint8Array;
  readonly secretKey: Uint8Array;
  readonly publicKeyHash: Hex;
};

export class InvalidAccountKeyIndexError extends TaggedError("InvalidAccountKeyIndexError")<{
  index: number;
  message: string;
}> {}

export class InvalidAccountKeyError extends TaggedError("InvalidAccountKeyError")<{
  message: string;
  cause: unknown;
}> {}

export type DeriveAccountKeyError = InvalidBagSeedError | InvalidAccountKeyIndexError;

const checkIndex = (index: number): Result<number, InvalidAccountKeyIndexError> =>
  isKeyIndex(index)
    ? Result.ok(index)
    : Result.err(
        new InvalidAccountKeyIndexError({
          index,
          message: `An account key number is a whole number from 0 to ${MAX_ACCOUNT_KEY_INDEX}, but it is ${index}.`,
        }),
      );

const accountKeyFromSeed = (index: number, seed: Uint8Array): AccountKey => {
  const { publicKey, secretKey } = keyPairFromSeed(seed);
  return { index, seed, publicKey, secretKey, publicKeyHash: keccak256(publicKey) };
};

export const deriveAccountKey = (
  bagSeed: Uint8Array,
  index: number,
): Result<AccountKey, DeriveAccountKeyError> =>
  checkBagSeed(bagSeed).andThen((seed) =>
    checkIndex(index).map((checked) =>
      accountKeyFromSeed(checked, bagKeySeed(seed, accountKeyLabel(checked))),
    ),
  );

export type AccountKeySignature = {
  readonly signature: Uint8Array;
  readonly precompileInput: Uint8Array;
};

export const signWithAccountKey = (
  accountKey: AccountKey,
  message: Uint8Array,
): Result<AccountKeySignature, InvalidAccountKeyError> =>
  Result.try({
    try: () => ML_DSA_65_SIGNER.sign(message, accountKey.secretKey),
    catch: (cause) =>
      new InvalidAccountKeyError({
        message: "The account key cannot sign. Derive it again with deriveAccountKey.",
        cause,
      }),
  }).map((signature) => ({
    signature,
    precompileInput: ML_DSA_65_SIGNER.encodeInput(accountKey.publicKey, signature, message),
  }));
