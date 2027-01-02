import { Result, TaggedError } from "better-result";
import { bytesToHex } from "viem";
import type { Hex } from "../vectors/file.ts";
import { COMMITTEE_SEED_LENGTH, committeeKeyHash, committeeKeyPair } from "./committee.ts";

export const SCREENER_SEED_LENGTH = COMMITTEE_SEED_LENGTH;

export type ScreenerPublicKey = {
  readonly publicKey: Hex;
  readonly keyHash: Hex;
};

export class InvalidScreenerSeedError extends TaggedError("InvalidScreenerSeedError")<{
  length: number;
  message: string;
}> {}

export const screenerPublicKey = (
  seed: Uint8Array,
): Result<ScreenerPublicKey, InvalidScreenerSeedError> => {
  if (seed.length !== SCREENER_SEED_LENGTH) {
    return Result.err(
      new InvalidScreenerSeedError({
        length: seed.length,
        message: `The Screener seed must have ${SCREENER_SEED_LENGTH} bytes, but it has ${seed.length}.`,
      }),
    );
  }
  const { publicKey } = committeeKeyPair(seed);
  return Result.ok({ publicKey: bytesToHex(publicKey), keyHash: committeeKeyHash(publicKey) });
};
