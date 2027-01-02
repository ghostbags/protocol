import { BaseError, UserRejectedRequestError } from "viem";
import { NoWalletAccountError } from "./no-wallet-account-error.ts";
import { RpcRequestError } from "./rpc-request-error.ts";
import { WalletRejectedError } from "./wallet-rejected-error.ts";

export type ChainError = NoWalletAccountError | RpcRequestError | WalletRejectedError;

const isWalletRejection = (cause: unknown): boolean =>
  cause instanceof BaseError &&
  cause.walk((inner) => inner instanceof UserRejectedRequestError) !== null;

const walletAccountError = (cause: unknown): NoWalletAccountError | undefined => {
  const found =
    cause instanceof BaseError ? cause.walk((inner) => NoWalletAccountError.is(inner)) : null;
  return NoWalletAccountError.is(found) ? found : undefined;
};

export const toChainError = (cause: unknown): ChainError => {
  const noAccount = walletAccountError(cause);
  if (noAccount !== undefined) {
    return noAccount;
  }
  return isWalletRejection(cause)
    ? new WalletRejectedError({ message: "The wallet rejected the request.", cause })
    : new RpcRequestError({ message: "The chain RPC request failed.", cause });
};
