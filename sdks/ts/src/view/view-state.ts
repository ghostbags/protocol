import type { Hex } from "viem";
import type { BagState, NoteChannel } from "../bag/bag-state.ts";
import type { Address } from "../chains/types.ts";

export type ViewSpentStatus = "spent" | "unspent" | "unknown";

export type ViewNoteFields = {
  readonly leafIndex: number;
  readonly commitment: Hex;
  readonly token: Address;
  readonly asset: number;
  readonly value: bigint;
  readonly blinding: string;
  readonly channel: NoteChannel;
  readonly messageNumber: number;
  readonly blockNumber: bigint;
  readonly transactionHash: Hex;
};

export type ReceivedViewNote = ViewNoteFields & {
  readonly direction: "received";
  readonly spent: ViewSpentStatus;
};

export type SentViewNote = ViewNoteFields & {
  readonly direction: "sent";
  readonly receiver: string;
  readonly spent: "unknown";
};

export type ViewNote = ReceivedViewNote | SentViewNote;

export type ViewState = Omit<BagState, "notes"> & {
  readonly notes: ReadonlyArray<ViewNote>;
};
