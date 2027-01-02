import { InvalidAmountTextError } from "./invalid-amount-text-error.ts";
import { InvalidDecimalsError } from "./invalid-decimals-error.ts";
import { RpcRequestError } from "./rpc-request-error.ts";
import { WalletRejectedError } from "./wallet-rejected-error.ts";

export const GHOST_BAGS_ERRORS = {
  InvalidAmountTextError,
  InvalidDecimalsError,
  RpcRequestError,
  WalletRejectedError,
};
