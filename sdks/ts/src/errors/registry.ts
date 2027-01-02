import { InvalidAmountTextError } from "./invalid-amount-text-error.ts";
import { InvalidAppKeyError } from "./invalid-app-key-error.ts";
import { InvalidAppKeyIndexError } from "./invalid-app-key-index-error.ts";
import { InvalidBagSeedError } from "./invalid-bag-seed-error.ts";
import { InvalidDecimalsError } from "./invalid-decimals-error.ts";
import { RpcRequestError } from "./rpc-request-error.ts";
import { WalletRejectedError } from "./wallet-rejected-error.ts";

export const GHOST_BAGS_ERRORS = {
  InvalidAmountTextError,
  InvalidAppKeyError,
  InvalidAppKeyIndexError,
  InvalidBagSeedError,
  InvalidDecimalsError,
  RpcRequestError,
  WalletRejectedError,
};
