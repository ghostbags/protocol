import { AppKeyAlreadyRegisteredError } from "./app-key-already-registered-error.ts";
import { AppRegistrationFailedError } from "./app-registration-failed-error.ts";
import { AppRegistrationRejectedError } from "./app-registration-rejected-error.ts";
import { ContractNotDeployedError } from "./contract-not-deployed-error.ts";
import { InvalidAmountTextError } from "./invalid-amount-text-error.ts";
import { InvalidAppFeeError } from "./invalid-app-fee-error.ts";
import { InvalidAppKeyError } from "./invalid-app-key-error.ts";
import { InvalidAppKeyIndexError } from "./invalid-app-key-index-error.ts";
import { InvalidAppRegistrationError } from "./invalid-app-registration-error.ts";
import { InvalidBagSeedError } from "./invalid-bag-seed-error.ts";
import { InvalidDecimalsError } from "./invalid-decimals-error.ts";
import { RpcRequestError } from "./rpc-request-error.ts";
import { WalletRejectedError } from "./wallet-rejected-error.ts";

export const GHOST_BAGS_ERRORS = {
  AppKeyAlreadyRegisteredError,
  AppRegistrationFailedError,
  AppRegistrationRejectedError,
  ContractNotDeployedError,
  InvalidAmountTextError,
  InvalidAppFeeError,
  InvalidAppKeyError,
  InvalidAppKeyIndexError,
  InvalidAppRegistrationError,
  InvalidBagSeedError,
  InvalidDecimalsError,
  RpcRequestError,
  WalletRejectedError,
};
