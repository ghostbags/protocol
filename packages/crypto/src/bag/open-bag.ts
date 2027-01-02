import { accountAddress, owner, selfChannel, spendingKey } from "@orbinum/crypto";
import { panic, Result, TaggedError } from "better-result";
import { checkBagSeed } from "../keys/app-key.ts";
import type { InvalidBagSeedError } from "../keys/app-key.ts";
import type { Hex } from "../vectors/file.ts";

export const BAG_ACCOUNT = 0;

export type Bag = {
  readonly account: typeof BAG_ACCOUNT;
  readonly seed: Uint8Array;
  readonly spendingKey: string;
  readonly owner: string;
  readonly selfChannel: string;
  readonly keyBundle: Hex;
};

export const BAG_SECRET_FIELDS = ["seed", "spendingKey", "selfChannel"] as const;

export class CryptoNotLoadedError extends TaggedError("CryptoNotLoadedError")<{
  message: string;
  cause: unknown;
}> {}

export type OpenBagError = InvalidBagSeedError | CryptoNotLoadedError;

type LibraryAccount = {
  readonly spendingKey: string;
  readonly owner: string;
  readonly selfChannel: string;
  readonly keyBundle: Hex;
};

type LibraryOutput = {
  readonly spendingKey: string;
  readonly owner: string;
  readonly selfChannel: string;
  readonly addressJson: string;
};

type ParsedJson = { readonly value: unknown };

const bundleField = ({ value }: ParsedJson): Hex =>
  typeof value === "object" &&
  value !== null &&
  "bundle" in value &&
  typeof value.bundle === "string"
    ? `0x${value.bundle}`
    : panic("The @orbinum/crypto account address has no key bundle.");

const bundleOf = (addressJson: string): Hex =>
  Result.try((): ParsedJson => ({ value: JSON.parse(addressJson) })).match({
    ok: bundleField,
    err: (error) => panic("The @orbinum/crypto account address is not JSON.", error.cause),
  });

const callLibrary = (seed: Uint8Array): Result<LibraryOutput, CryptoNotLoadedError> =>
  Result.try({
    try: (): LibraryOutput => {
      const sk = spendingKey(seed, BAG_ACCOUNT);
      return {
        spendingKey: sk,
        owner: owner(sk),
        selfChannel: selfChannel(seed, BAG_ACCOUNT),
        addressJson: accountAddress(seed, BAG_ACCOUNT),
      };
    },
    catch: (cause) =>
      new CryptoNotLoadedError({
        message:
          "The @orbinum/crypto WASM module is not loaded, so the bag cannot be opened. Load the module first, then open the bag again.",
        cause,
      }),
  });

const readAccount = (seed: Uint8Array): Result<LibraryAccount, CryptoNotLoadedError> =>
  callLibrary(seed).map(({ addressJson, ...keys }) => ({
    ...keys,
    keyBundle: bundleOf(addressJson),
  }));

const hideSecrets = (bag: Bag): Bag => {
  const copy = { ...bag };
  BAG_SECRET_FIELDS.forEach((field) => Object.defineProperty(copy, field, { enumerable: false }));
  return Object.freeze(copy);
};

export const openBag = (seed: Uint8Array): Result<Bag, OpenBagError> =>
  checkBagSeed(seed).andThen((checked) =>
    readAccount(checked).map((account) =>
      hideSecrets({ account: BAG_ACCOUNT, seed: Uint8Array.from(checked), ...account }),
    ),
  );
