import { bagSeedToMnemonic as toMnemonic } from "@ghostbags/crypto";
import type { InvalidBagSeedError } from "@ghostbags/crypto";
import { throwOnErrorSync } from "../shell/throw-on-error.ts";

export type BagSeedToMnemonicErrorType = InvalidBagSeedError;

export const bagSeedToMnemonic: (seed: Uint8Array) => string = throwOnErrorSync(toMnemonic);
