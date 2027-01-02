import { Result } from "better-result";
import type { Address } from "../chains/types.ts";
import type { GhostClientData } from "../client/create-ghost-client.ts";
import { toPublicClient } from "../client/viem-clients.ts";
import { ghostPoolAbi } from "../contracts/ghost-pool-abi.ts";
import { toChainError } from "../errors/to-chain-error.ts";
import type { ChainError } from "../errors/to-chain-error.ts";

export type UnshieldQuote = {
  readonly protocolFeeBps: number;
  readonly appFeeBps: number;
  readonly protocolFee: bigint;
  readonly appFee: bigint;
  readonly netAmount: bigint;
  readonly protocolFeeRecipient: Address;
  readonly appFeeRecipient: Address;
};

export const quoteUnshield = (
  client: GhostClientData,
  pool: Address,
  parameters: { readonly token: Address; readonly amount: bigint; readonly appId: number },
): Promise<Result<UnshieldQuote, ChainError>> =>
  Result.tryPromise({
    try: () =>
      toPublicClient(client).readContract({
        address: pool,
        abi: ghostPoolAbi,
        functionName: "quoteUnshield",
        args: [parameters.token, parameters.amount, BigInt(parameters.appId)],
      }),
    catch: toChainError,
  });
