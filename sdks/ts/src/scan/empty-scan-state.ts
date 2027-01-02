import { EMPTY_NOTE_FRONTIER, frontierRoot } from "@ghostbags/crypto";
import type { CryptoNotLoadedError } from "@ghostbags/crypto";
import type { Result } from "better-result";
import type { BagChannels, BagState } from "../bag/bag-state.ts";
import type { Address } from "../chains/types.ts";

export const NEW_BAG_CHANNELS: BagChannels = {
  self: { nextMessage: 1 },
  inbound: [],
  outbound: [],
  nextOutgoingIndex: 0,
};

export const emptyScanState = (
  chainId: number,
  pool: Address,
  owner: string,
  channels: BagChannels = NEW_BAG_CHANNELS,
): Result<BagState, CryptoNotLoadedError> =>
  frontierRoot(EMPTY_NOTE_FRONTIER).map((root) => ({
    chainId,
    pool,
    owner,
    tree: EMPTY_NOTE_FRONTIER,
    root: `0x${root}`,
    channels,
    tokens: [],
    notes: [],
  }));
