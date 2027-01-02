import { accountAddress, owner, selfChannel, spendingKey } from "@orbinum/crypto";
import { panic, Result, TaggedError } from "better-result";
import { fromOrbinumAddress } from "../address/ghost-address.ts";
import { isDigest } from "../field/digest.ts";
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
  readonly ghostAddress: string;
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
} & LibraryAddress;

type LibraryAddress = {
  readonly keyBundle: Hex;
  readonly ghostAddress: string;
};

type LibraryOutput = {
  readonly spendingKey: string;
  readonly owner: string;
  readonly selfChannel: string;
  readonly addressJson: string;
};

type ParsedJson = { readonly value: unknown };

const ghostAddressOfLibrary = (address: string): string =>
  fromOrbinumAddress(address).match({
    ok: (ghostAddress) => ghostAddress,
    err: (error) => panic("The @orbinum/crypto account address is not an orbpq1 address.", error),
  });

const addressFields = ({ value }: ParsedJson): LibraryAddress =>
  typeof value === "object" &&
  value !== null &&
  "bundle" in value &&
  typeof value.bundle === "string" &&
  "address" in value &&
  typeof value.address === "string"
    ? { keyBundle: `0x${value.bundle}`, ghostAddress: ghostAddressOfLibrary(value.address) }
    : panic("The @orbinum/crypto account address has no key bundle or address.");

const addressOf = (addressJson: string): LibraryAddress =>
  Result.try((): ParsedJson => ({ value: JSON.parse(addressJson) })).match({
    ok: addressFields,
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
    ...addressOf(addressJson),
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

export const isSpendingKeyOf = (
  spendingKey: unknown,
  bagOwner: string,
): Result<boolean, CryptoNotLoadedError> =>
  typeof spendingKey === "string" && isDigest(spendingKey)
    ? Result.try({
        try: () => owner(spendingKey) === bagOwner,
        catch: (cause) =>
          new CryptoNotLoadedError({
            message:
              "The @orbinum/crypto WASM module is not loaded, so the spending key of the Bag cannot be checked. Load the module first, then try again.",
            cause,
          }),
      })
    : Result.ok(false);
