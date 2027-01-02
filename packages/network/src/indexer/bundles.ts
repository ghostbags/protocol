import { ghostAddressOf, parseGhostAddress } from "@ghostbags/crypto";
import type { InvalidGhostAddressError } from "@ghostbags/crypto";
import { Result, TaggedError } from "better-result";
import type { Hex } from "viem";
import { keccak256 } from "viem";

export type BundleRegisteredLog = {
  readonly commitment: Hex;
  readonly keyBundle: Hex;
  readonly blockNumber: bigint;
  readonly transactionHash: Hex;
};

export type BundleRecord = BundleRegisteredLog & {
  readonly ghostAddress: string;
};

export type BundleIndex = Readonly<Record<string, BundleRecord>>;

export const EMPTY_BUNDLE_INDEX: BundleIndex = {};

export const bundleCount = (index: BundleIndex): number => Object.keys(index).length;

export class BundleNotFoundError extends TaggedError("BundleNotFoundError")<{
  ghostAddress: string;
  message: string;
}> {}

export type FindBundleError = InvalidGhostAddressError | BundleNotFoundError;

const recordOf = (log: BundleRegisteredLog): BundleRecord | undefined => {
  const keyBundle: Hex = `0x${log.keyBundle.slice(2).toLowerCase()}`;
  return keccak256(keyBundle) === log.commitment.toLowerCase()
    ? ghostAddressOf(keyBundle).match({
        ok: (ghostAddress) => ({ ...log, keyBundle, ghostAddress }),
        err: () => undefined,
      })
    : undefined;
};

export const addBundleLogs = (
  index: BundleIndex,
  logs: ReadonlyArray<BundleRegisteredLog>,
): BundleIndex => {
  const next: Record<string, BundleRecord> = { ...index };
  for (const record of logs.map(recordOf)) {
    if (record !== undefined && !Object.hasOwn(next, record.ghostAddress)) {
      next[record.ghostAddress] = record;
    }
  }
  return next;
};

export const findBundle = (
  index: BundleIndex,
  ghostAddress: string,
): Result<BundleRecord, FindBundleError> =>
  parseGhostAddress(ghostAddress).andThen((address) => {
    const record = Object.hasOwn(index, address) ? index[address] : undefined;
    return record === undefined
      ? Result.err(
          new BundleNotFoundError({
            ghostAddress: address,
            message: `No key bundle is registered for ${address}.`,
          }),
        )
      : Result.ok(record);
  });
