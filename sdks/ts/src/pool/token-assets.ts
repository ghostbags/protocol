import { Result } from "better-result";
import type { Address } from "../chains/types.ts";
import type { GhostClientData } from "../client/create-ghost-client.ts";
import { toPublicClient } from "../client/viem-clients.ts";
import { ghostPoolAbi } from "../contracts/ghost-pool-abi.ts";
import { poolSettingsAbi } from "../contracts/pool-settings-abi.ts";
import { toChainError } from "../errors/to-chain-error.ts";
import type { ChainError } from "../errors/to-chain-error.ts";
import type { TokenAsset } from "../bag/bag-state.ts";

const readTokenAssets = async (
  client: GhostClientData,
  pool: Address,
): Promise<ReadonlyArray<TokenAsset>> => {
  const reader = toPublicClient(client);
  const settings = await reader.readContract({
    address: pool,
    abi: ghostPoolAbi,
    functionName: "settings",
  });
  const tokens = await reader.readContract({
    address: settings,
    abi: poolSettingsAbi,
    functionName: "tokens",
  });
  return Promise.all(
    tokens.map(async (token) => ({
      token,
      asset: await reader.readContract({
        address: settings,
        abi: poolSettingsAbi,
        functionName: "assetOf",
        args: [token],
      }),
    })),
  );
};

export const tokenAssets = (
  client: GhostClientData,
  pool: Address,
): Promise<Result<ReadonlyArray<TokenAsset>, ChainError>> =>
  Result.tryPromise({ try: () => readTokenAssets(client, pool), catch: toChainError });
