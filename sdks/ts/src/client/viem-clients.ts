import { createPublicClient, createWalletClient } from "viem";
import type { Address, PublicClient, WalletClient } from "viem";
import { toViemTransport } from "../transports/to-viem-transport.ts";
import type { GhostClientData } from "./create-ghost-client.ts";

export const toPublicClient = (client: GhostClientData): PublicClient =>
  createPublicClient({ chain: client.chain, transport: toViemTransport(client.transport) });

export const toWalletClient = (client: GhostClientData, account: Address): WalletClient =>
  createWalletClient({
    account,
    chain: client.chain,
    transport: toViemTransport(client.transport),
  });
