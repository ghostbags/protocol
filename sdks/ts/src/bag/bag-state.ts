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
  readonly channel: NoteChannel;
  readonly messageNumber: number;
  readonly blockNumber: bigint;
  readonly transactionHash: Hex;
  readonly spent: boolean;
};

export type NoteChannel = "self" | Hex;

export type SelfChannelState = {
  readonly nextMessage: number;
};

export type InboundChannel = {
  readonly channel: Hex;
  readonly nextMessage: number;
  readonly openedAt: number;
};

export type PendingOutboundChannel = {
  readonly status: "pending";
  readonly receiver: string;
  readonly channel: Hex;
  readonly outgoingIndex: number;
};

export type OpenOutboundChannel = {
  readonly status: "open";
  readonly receiver: string;
  readonly channel: Hex;
  readonly outgoingIndex: number;
  readonly nextMessage: number;
  readonly openedAt: number;
};

export type OutboundChannel = PendingOutboundChannel | OpenOutboundChannel;

export type BagChannels = {
  readonly self: SelfChannelState;
  readonly inbound: ReadonlyArray<InboundChannel>;
  readonly outbound: ReadonlyArray<OutboundChannel>;
  readonly nextOutgoingIndex: number;
};

export type TokenAsset = {
  readonly token: Address;
  readonly asset: number;
};

export type ShieldMemoCursor = {
  readonly next: bigint;
  readonly selfTags: ReadonlyArray<Hex>;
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
  readonly shieldMemos?: ShieldMemoCursor;
};
