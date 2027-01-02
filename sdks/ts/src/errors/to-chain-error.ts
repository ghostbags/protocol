import { BaseError, UserRejectedRequestError } from "viem";
import { RpcRequestError } from "./rpc-request-error.ts";
import { WalletRejectedError } from "./wallet-rejected-error.ts";

export type ChainError = RpcRequestError | WalletRejectedError;

const isWalletRejection = (cause: unknown): boolean =>
  cause instanceof BaseError &&
  cause.walk((inner) => inner instanceof UserRejectedRequestError) !== null;

export const toChainError = (cause: unknown): ChainError =>
  isWalletRejection(cause)
    ? new WalletRejectedError({ message: "The wallet rejected the request.", cause })
    : new RpcRequestError({ message: "The chain RPC request failed.", cause });
