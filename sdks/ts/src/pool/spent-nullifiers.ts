import { Result } from "better-result";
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

const readSpent = (client: GhostClientData, pool: Address, nullifier: Hex): Promise<boolean> =>
  toPublicClient(client).readContract({
    address: pool,
    abi: ghostPoolAbi,
    functionName: "nullifierSpent",
    args: [nullifier],
  });

export const poolSpentNullifiers =
  (client: GhostClientData, pool: Address): SpentNullifiers =>
  (nullifiers) =>
    Result.tryPromise({
      try: (): Promise<ReadonlyArray<boolean>> =>
        Promise.all(nullifiers.map((nullifier) => readSpent(client, pool, nullifier))),
      catch: toChainError,
    });
