import { AppKeyAlreadyRegisteredError } from "./app-key-already-registered-error.ts";
import { AppRegistrationFailedError } from "./app-registration-failed-error.ts";
import { AppRegistrationRejectedError } from "./app-registration-rejected-error.ts";
import { BagSeedExistsError } from "./bag-seed-exists-error.ts";
import { BagSeedNotFoundError } from "./bag-seed-not-found-error.ts";
import { BagSeedStorageError } from "./bag-seed-storage-error.ts";
import { ContractNotDeployedError } from "./contract-not-deployed-error.ts";
import { CryptoLoadError } from "./crypto-load-error.ts";
import { CryptoNotLoadedError } from "./crypto-not-loaded-error.ts";
import { InvalidAmountTextError } from "./invalid-amount-text-error.ts";
import { InvalidAppFeeError } from "./invalid-app-fee-error.ts";
import { InvalidAppKeyError } from "./invalid-app-key-error.ts";
import { InvalidAppKeyIndexError } from "./invalid-app-key-index-error.ts";
import { InvalidAppRegistrationError } from "./invalid-app-registration-error.ts";
import { InvalidBagSeedError } from "./invalid-bag-seed-error.ts";
import { InvalidDecimalsError } from "./invalid-decimals-error.ts";
import { InvalidEncryptedBagSeedError } from "./invalid-encrypted-bag-seed-error.ts";
import { InvalidMnemonicError } from "./invalid-mnemonic-error.ts";
import { InvalidPasswordError } from "./invalid-password-error.ts";
import { InvalidPrivateSendError } from "./invalid-private-send-error.ts";
import { InvalidShieldAmountError } from "./invalid-shield-amount-error.ts";
import { NoWalletAccountError } from "./no-wallet-account-error.ts";
import { ProverWorkerError } from "./prover-worker-error.ts";
import { RpcRequestError } from "./rpc-request-error.ts";
import { ShieldFailedError } from "./shield-failed-error.ts";
import { ShieldRejectedError } from "./shield-rejected-error.ts";
import { TransferProveError } from "./transfer-prove-error.ts";
import { ValueNotConservedError } from "./value-not-conserved-error.ts";
import { WalletRejectedError } from "./wallet-rejected-error.ts";
import { WrongPasswordError } from "./wrong-password-error.ts";

export const GHOST_BAGS_ERRORS = {
  AppKeyAlreadyRegisteredError,
  AppRegistrationFailedError,
  AppRegistrationRejectedError,
  BagSeedExistsError,
  BagSeedNotFoundError,
  BagSeedStorageError,
  ContractNotDeployedError,
  CryptoLoadError,
  CryptoNotLoadedError,
  InvalidAmountTextError,
  InvalidAppFeeError,
  InvalidAppKeyError,
  InvalidAppKeyIndexError,
  InvalidAppRegistrationError,
  InvalidBagSeedError,
  InvalidDecimalsError,
  InvalidEncryptedBagSeedError,
  InvalidMnemonicError,
  InvalidPasswordError,
  InvalidPrivateSendError,
  InvalidShieldAmountError,
  NoWalletAccountError,
  ProverWorkerError,
  RpcRequestError,
  ShieldFailedError,
  ShieldRejectedError,
  TransferProveError,
  ValueNotConservedError,
  WalletRejectedError,
  WrongPasswordError,
};
