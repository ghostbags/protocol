import { AppChangeFailedError } from "./app-change-failed-error.ts";
import { AppChangeRejectedError } from "./app-change-rejected-error.ts";
import { AppKeyAlreadyRegisteredError } from "./app-key-already-registered-error.ts";
import { AppRegistrationFailedError } from "./app-registration-failed-error.ts";
import { AppRegistrationRejectedError } from "./app-registration-rejected-error.ts";
import { BagSeedExistsError } from "./bag-seed-exists-error.ts";
import { BagSeedNotFoundError } from "./bag-seed-not-found-error.ts";
import { BagSeedStorageError } from "./bag-seed-storage-error.ts";
import { BagStateMismatchError } from "./bag-state-mismatch-error.ts";
import { BundleAlreadyRegisteredError } from "./bundle-already-registered-error.ts";
import { BundleNotFoundError } from "./bundle-not-found-error.ts";
import { BundleNotRegisteredError } from "./bundle-not-registered-error.ts";
import { BundleRegistrationFailedError } from "./bundle-registration-failed-error.ts";
import { BundleRegistrationRejectedError } from "./bundle-registration-rejected-error.ts";
import { ContractNotDeployedError } from "./contract-not-deployed-error.ts";
import { CryptoLoadError } from "./crypto-load-error.ts";
import { CryptoNotLoadedError } from "./crypto-not-loaded-error.ts";
import { GhostAccountAlreadyDeployedError } from "./ghost-account-already-deployed-error.ts";
import { GhostAccountFailedError } from "./ghost-account-failed-error.ts";
import { GhostAccountNotDeployedError } from "./ghost-account-not-deployed-error.ts";
import { GhostAccountRejectedError } from "./ghost-account-rejected-error.ts";
import { IndexerUnavailableError } from "./indexer-unavailable-error.ts";
import { InsufficientBalanceError } from "./insufficient-balance-error.ts";
import { InvalidAccountKeyError } from "./invalid-account-key-error.ts";
import { InvalidAccountKeyIndexError } from "./invalid-account-key-index-error.ts";
import { InvalidAmountTextError } from "./invalid-amount-text-error.ts";
import { InvalidAppChangeError } from "./invalid-app-change-error.ts";
import { InvalidAppFeeError } from "./invalid-app-fee-error.ts";
import { InvalidAppKeyError } from "./invalid-app-key-error.ts";
import { InvalidAppKeyIndexError } from "./invalid-app-key-index-error.ts";
import { InvalidAppRegistrationError } from "./invalid-app-registration-error.ts";
import { InvalidBagSeedError } from "./invalid-bag-seed-error.ts";
import { InvalidDecimalsError } from "./invalid-decimals-error.ts";
import { InvalidEncryptedBagSeedError } from "./invalid-encrypted-bag-seed-error.ts";
import { InvalidGhostAccountCallError } from "./invalid-ghost-account-call-error.ts";
import { InvalidGhostAddressError } from "./invalid-ghost-address-error.ts";
import { InvalidIndexerNotesError } from "./invalid-indexer-notes-error.ts";
import { InvalidKeyBundleError } from "./invalid-key-bundle-error.ts";
import { InvalidMemoNoteError } from "./invalid-memo-note-error.ts";
import { InvalidMnemonicError } from "./invalid-mnemonic-error.ts";
import { InvalidPasswordError } from "./invalid-password-error.ts";
import { InvalidPrivateKeyError } from "./invalid-private-key-error.ts";
import { InvalidPrivateSendError } from "./invalid-private-send-error.ts";
import { InvalidSendAmountError } from "./invalid-send-amount-error.ts";
import { InvalidShieldAmountError } from "./invalid-shield-amount-error.ts";
import { InvalidUnshieldError } from "./invalid-unshield-error.ts";
import { InvalidViewKeyError } from "./invalid-view-key-error.ts";
import { InvalidWalletRequestError } from "./invalid-wallet-request-error.ts";
import { KeyBundleMismatchError } from "./key-bundle-mismatch-error.ts";
import { MergedNoteNotFoundError } from "./merged-note-not-found-error.ts";
import { NoSpendingKeyError } from "./no-spending-key-error.ts";
import { NoWalletAccountError } from "./no-wallet-account-error.ts";
import { NoteNotInTreeError } from "./note-not-in-tree-error.ts";
import { NoteTooSmallError } from "./note-too-small-error.ts";
import { ProverTimeoutError } from "./prover-timeout-error.ts";
import { ProverWorkerError } from "./prover-worker-error.ts";
import { RefundFailedError } from "./refund-failed-error.ts";
import { RefundNotAvailableError } from "./refund-not-available-error.ts";
import { RefundRejectedError } from "./refund-rejected-error.ts";
import { RpcRequestError } from "./rpc-request-error.ts";
import { SendNotLandedError } from "./send-not-landed-error.ts";
import { SendRejectedError } from "./send-rejected-error.ts";
import { ServiceNotConfiguredError } from "./service-not-configured-error.ts";
import { ShieldFailedError } from "./shield-failed-error.ts";
import { ShieldNotFoundError } from "./shield-not-found-error.ts";
import { ShieldRejectedError } from "./shield-rejected-error.ts";
import { TransferProveError } from "./transfer-prove-error.ts";
import { UnknownAppError } from "./unknown-app-error.ts";
import { UnknownAssetError } from "./unknown-asset-error.ts";
import { UnknownShieldStatusError } from "./unknown-shield-status-error.ts";
import { UnshieldNotLandedError } from "./unshield-not-landed-error.ts";
import { UnshieldProveError } from "./unshield-prove-error.ts";
import { UnshieldRejectedError } from "./unshield-rejected-error.ts";
import { ValueNotConservedError } from "./value-not-conserved-error.ts";
import { VerifierUnavailableError } from "./verifier-unavailable-error.ts";
import { ViewKeyMismatchError } from "./view-key-mismatch-error.ts";
import { WalletRejectedError } from "./wallet-rejected-error.ts";
import { WrongAppKeyError } from "./wrong-app-key-error.ts";
import { WrongPasswordError } from "./wrong-password-error.ts";

export const GHOST_BAGS_ERRORS = {
  AppChangeFailedError,
  AppChangeRejectedError,
  AppKeyAlreadyRegisteredError,
  AppRegistrationFailedError,
  AppRegistrationRejectedError,
  BagSeedExistsError,
  BagSeedNotFoundError,
  BagSeedStorageError,
  BagStateMismatchError,
  BundleAlreadyRegisteredError,
  BundleNotFoundError,
  BundleNotRegisteredError,
  BundleRegistrationFailedError,
  BundleRegistrationRejectedError,
  ContractNotDeployedError,
  CryptoLoadError,
  CryptoNotLoadedError,
  GhostAccountAlreadyDeployedError,
  GhostAccountFailedError,
  GhostAccountNotDeployedError,
  GhostAccountRejectedError,
  IndexerUnavailableError,
  InsufficientBalanceError,
  InvalidAccountKeyError,
  InvalidAccountKeyIndexError,
  InvalidAmountTextError,
  InvalidAppChangeError,
  InvalidAppFeeError,
  InvalidAppKeyError,
  InvalidAppKeyIndexError,
  InvalidAppRegistrationError,
  InvalidBagSeedError,
  InvalidDecimalsError,
  InvalidEncryptedBagSeedError,
  InvalidGhostAccountCallError,
  InvalidGhostAddressError,
  InvalidIndexerNotesError,
  InvalidKeyBundleError,
  InvalidMemoNoteError,
  InvalidMnemonicError,
  InvalidPasswordError,
  InvalidPrivateKeyError,
  InvalidPrivateSendError,
  InvalidSendAmountError,
  InvalidShieldAmountError,
  InvalidUnshieldError,
  InvalidViewKeyError,
  InvalidWalletRequestError,
  KeyBundleMismatchError,
  MergedNoteNotFoundError,
  NoSpendingKeyError,
  NoWalletAccountError,
  NoteNotInTreeError,
  NoteTooSmallError,
  ProverTimeoutError,
  ProverWorkerError,
  RefundFailedError,
  RefundNotAvailableError,
  RefundRejectedError,
  RpcRequestError,
  SendNotLandedError,
  SendRejectedError,
  ServiceNotConfiguredError,
  ShieldFailedError,
  ShieldNotFoundError,
  ShieldRejectedError,
  TransferProveError,
  UnknownAppError,
  UnknownAssetError,
  UnknownShieldStatusError,
  UnshieldNotLandedError,
  UnshieldProveError,
  UnshieldRejectedError,
  ValueNotConservedError,
  VerifierUnavailableError,
  ViewKeyMismatchError,
  WalletRejectedError,
  WrongAppKeyError,
  WrongPasswordError,
};
