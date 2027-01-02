import { mnemonicToBagSeed as toBagSeed } from "@ghostbags/crypto";
import type { InvalidMnemonicError } from "@ghostbags/crypto";
import { throwOnErrorSync } from "../shell/throw-on-error.ts";

export type MnemonicToBagSeedErrorType = InvalidMnemonicError;

export const mnemonicToBagSeed: (mnemonic: string) => Uint8Array = throwOnErrorSync(toBagSeed);
