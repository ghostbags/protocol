import { panic } from "better-result";
import { BAG_SEED_LENGTH } from "../keys/app-key.ts";

export type RandomBytes = (length: number) => Uint8Array;

export const randomExactly = (
  randomBytes: RandomBytes,
  length: number,
  name: string,
): Uint8Array => {
  const bytes = randomBytes(length);
  return bytes.length === length
    ? Uint8Array.from(bytes)
    : panic(
        `The random source gave ${bytes.length} bytes for ${name}, but ${name} needs ${length} bytes.`,
      );
};

export const createBagSeed = (randomBytes: RandomBytes): Uint8Array =>
  randomExactly(randomBytes, BAG_SEED_LENGTH, "a bag seed");
