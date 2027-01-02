import { Result } from "better-result";
import type { Hex } from "viem";
import type { Address } from "../chains/types.ts";
import type { GhostClientData } from "../client/create-ghost-client.ts";
import { toPublicClient } from "../client/viem-clients.ts";
import { toChainError } from "../errors/to-chain-error.ts";
import type { ChainError } from "../errors/to-chain-error.ts";
import { UnknownAppError } from "../errors/unknown-app-error.ts";
import { ghostPassAbi } from "./ghost-pass-abi.ts";
import { revertReason } from "./revert-reason.ts";

export type PendingFeeIncrease = {
  readonly feeBps: number;
  readonly effectiveAt: bigint;
};

export type AppState = {
  readonly appId: number;
  readonly name: string;
  readonly feeRecipient: Address;
  readonly feeBps: number;
  readonly nonce: bigint;
  readonly publicKeyHash: Hex;
  readonly pendingFeeIncrease: PendingFeeIncrease | undefined;
};

const toReadError =
  (appId: number) =>
  (cause: unknown): UnknownAppError | ChainError =>
    revertReason(cause) === "UnknownApp"
      ? new UnknownAppError({
          appId,
          message: `GhostPass has no App ${appId}. Register the App first, or check the App ID.`,
        })
      : toChainError(cause);

export const readApp = (
  client: GhostClientData,
  ghostPass: Address,
  appId: number,
): Promise<Result<AppState, UnknownAppError | ChainError>> =>
  Result.tryPromise({
    try: async (): Promise<AppState> => {
      const chain = toPublicClient(client);
      const args = [BigInt(appId)] as const;
      const [current, pending] = await Promise.all([
        chain.readContract({ address: ghostPass, abi: ghostPassAbi, functionName: "app", args }),
        chain.readContract({
          address: ghostPass,
          abi: ghostPassAbi,
          functionName: "pendingFeeIncrease",
          args,
        }),
      ]);
      return {
        appId,
        name: current.name,
        feeRecipient: current.feeRecipient,
        feeBps: current.feeBps,
        nonce: current.nonce,
        publicKeyHash: current.publicKeyHash,
        pendingFeeIncrease: pending.effectiveAt === 0n ? undefined : pending,
      };
    },
    catch: toReadError(appId),
  });
