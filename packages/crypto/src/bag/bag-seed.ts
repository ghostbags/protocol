import { panic } from "better-result";
import { BAG_SEED_LENGTH } from "../keys/app-key.ts";

export type RandomBytes = (length: number) => Uint8Array;

export const createBagSeed = (randomBytes: RandomBytes): Uint8Array => {
  const seed = randomBytes(BAG_SEED_LENGTH);
  return seed.length === BAG_SEED_LENGTH
    ? Uint8Array.from(seed)
    : panic(
        `The random source gave ${seed.length} bytes for a bag seed, but a bag seed needs ${BAG_SEED_LENGTH} bytes.`,
      );
};
