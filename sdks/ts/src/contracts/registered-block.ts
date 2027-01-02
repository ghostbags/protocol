import { Result } from "better-result";
import type { Hex } from "viem";
import type { Address } from "../chains/types.ts";
import type { GhostClientData } from "../client/create-ghost-client.ts";
import { toPublicClient } from "../client/viem-clients.ts";
import { toChainError } from "../errors/to-chain-error.ts";
import type { ChainError } from "../errors/to-chain-error.ts";
import { ghostDirectoryAbi } from "./ghost-directory-abi.ts";

export const registeredBlock = (
  client: GhostClientData,
  ghostDirectory: Address,
  commitment: Hex,
): Promise<Result<bigint, ChainError>> =>
  Result.tryPromise({
    try: () =>
      toPublicClient(client).readContract({
        address: ghostDirectory,
        abi: ghostDirectoryAbi,
        functionName: "registeredBlock",
        args: [commitment],
      }),
    catch: toChainError,
  });
