import { EMPTY_NOTE_FRONTIER } from "@ghostbags/crypto";
import type { Address } from "../src/chains/index.ts";
import type { Bag, BagState } from "../src/index.ts";

export const emptyBagState = (
  chainId: number,
  pool: Address,
  bag: Pick<Bag, "owner">,
  nextMessage = 1,
): BagState => ({
  chainId,
  pool,
  owner: bag.owner,
  tree: EMPTY_NOTE_FRONTIER,
  root: `0x${"00".repeat(48)}`,
  channels: { self: { nextMessage }, inbound: [], outbound: [], nextOutgoingIndex: 0 },
  tokens: [],
  notes: [],
});
