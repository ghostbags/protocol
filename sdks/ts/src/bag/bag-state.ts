import type { NoteFrontier } from "@ghostbags/crypto";
import type { Hex } from "viem";
import type { Address } from "../chains/types.ts";

export type BagNote = {
  readonly leafIndex: number;
  readonly commitment: Hex;
  readonly nullifier: Hex;
  readonly token: Address;
  readonly asset: number;
  readonly value: bigint;
  readonly blinding: string;
  readonly channel: "self";
  readonly messageNumber: number;
  readonly blockNumber: bigint;
  readonly transactionHash: Hex;
  readonly spent: boolean;
};

export type SelfChannelState = {
  readonly nextMessage: number;
};

export type BagChannels = {
  readonly self: SelfChannelState;
};

export type TokenAsset = {
  readonly token: Address;
  readonly asset: number;
};

export type BagState = {
  readonly chainId: number;
  readonly pool: Address;
  readonly owner: string;
  readonly tree: NoteFrontier;
  readonly root: Hex;
  readonly channels: BagChannels;
  readonly tokens: ReadonlyArray<TokenAsset>;
  readonly notes: ReadonlyArray<BagNote>;
};
