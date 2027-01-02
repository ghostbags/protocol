import { Result } from "better-result";
import { BaseError, ContractFunctionRevertedError } from "viem";
import type { Hex } from "viem";
import type { Address } from "../chains/types.ts";
import type { GhostClientData } from "../client/create-ghost-client.ts";
import { toPublicClient } from "../client/viem-clients.ts";
import { ghostPoolAbi } from "../contracts/ghost-pool-abi.ts";
import { toChainError } from "../errors/to-chain-error.ts";
import type { ChainError } from "../errors/to-chain-error.ts";

export type SpentNullifiers = (
  nullifiers: ReadonlyArray<Hex>,
) => Promise<Result<ReadonlyArray<boolean>, ChainError>>;

const revertsWithNoData = (cause: unknown): boolean => {
  const reverted =
    cause instanceof BaseError
      ? cause.walk((inner) => inner instanceof ContractFunctionRevertedError)
      : null;
  return (
    reverted instanceof ContractFunctionRevertedError &&
    reverted.data === undefined &&
    (reverted.raw === undefined || reverted.raw === "0x")
  );
};

const readSpent = (client: GhostClientData, pool: Address, nullifier: Hex): Promise<boolean> =>
  toPublicClient(client).readContract({
    address: pool,
    abi: ghostPoolAbi,
    functionName: "nullifierSpent",
    args: [nullifier],
  });

const noneSpent = (
  nullifiers: ReadonlyArray<Hex>,
  cause: unknown,
): Result<ReadonlyArray<boolean>, ChainError> =>
  revertsWithNoData(cause)
    ? Result.ok(nullifiers.map(() => false))
    : Result.err(toChainError(cause));

export const poolSpentNullifiers =
  (client: GhostClientData, pool: Address): SpentNullifiers =>
  async (nullifiers) =>
    (
      await Result.tryPromise({
        try: (): Promise<ReadonlyArray<boolean>> =>
          Promise.all(nullifiers.map((nullifier) => readSpent(client, pool, nullifier))),
        catch: (cause) => cause,
      })
    ).tryRecover((cause) => noneSpent(nullifiers, cause));
