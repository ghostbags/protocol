import { Result } from "better-result";
import type { Hex } from "viem";
import type { Address } from "../chains/types.ts";
import type { GhostClientData } from "../client/create-ghost-client.ts";
import { toPublicClient } from "../client/viem-clients.ts";
import { ghostPoolAbi } from "../contracts/ghost-pool-abi.ts";
import { toChainError } from "../errors/to-chain-error.ts";
import type { ChainError } from "../errors/to-chain-error.ts";

export const isRecentRoot = (
  client: GhostClientData,
  pool: Address,
  root: Hex,
): Promise<Result<boolean, ChainError>> =>
  Result.tryPromise({
    try: () =>
      toPublicClient(client).readContract({
        address: pool,
        abi: ghostPoolAbi,
        functionName: "isRecentRoot",
        args: [root],
      }),
    catch: toChainError,
  });
