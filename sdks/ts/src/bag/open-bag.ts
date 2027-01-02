import { openBag as open } from "@ghostbags/crypto";
import type { Bag, CryptoNotLoadedError, InvalidBagSeedError } from "@ghostbags/crypto";
import { throwOnErrorSync } from "../shell/throw-on-error.ts";

export type OpenBagErrorType = CryptoNotLoadedError | InvalidBagSeedError;

export const openBag: (seed: Uint8Array) => Bag = throwOnErrorSync(open);
