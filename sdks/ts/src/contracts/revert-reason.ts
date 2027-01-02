import { BaseError, ContractFunctionRevertedError } from "viem";

export const revertReason = (cause: unknown): string | undefined => {
  const reverted =
    cause instanceof BaseError
      ? cause.walk((inner) => inner instanceof ContractFunctionRevertedError)
      : null;
  return reverted instanceof ContractFunctionRevertedError
    ? (reverted.data?.errorName ?? reverted.reason ?? "unknown")
    : undefined;
};

export const revertArgs = (cause: unknown): ReadonlyArray<unknown> => {
  const reverted =
    cause instanceof BaseError
      ? cause.walk((inner) => inner instanceof ContractFunctionRevertedError)
      : null;
  return reverted instanceof ContractFunctionRevertedError ? (reverted.data?.args ?? []) : [];
};
