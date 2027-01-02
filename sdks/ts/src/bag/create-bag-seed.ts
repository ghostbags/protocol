import { createBagSeed as createSeed } from "@ghostbags/crypto";
import { secureRandomBytes } from "../shell/defaults.ts";

export type CreateBagSeedParameters = {
  readonly randomBytes?: (length: number) => Uint8Array;
};

export const createBagSeed = (parameters: CreateBagSeedParameters = {}): Uint8Array =>
  createSeed(parameters.randomBytes ?? secureRandomBytes);
