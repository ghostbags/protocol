import { nextMessageNumber } from "@ghostbags/crypto";
import type { Bag, CryptoNotLoadedError } from "@ghostbags/crypto";
import type { Result } from "better-result";
import type { Hex } from "viem";
import type { SelfChannelState } from "../bag/bag-state.ts";

export type SelfMessage = {
  readonly messageNumber: number;
  readonly self: SelfChannelState;
};

export const takeSelfMessage = (
  bag: Pick<Bag, "selfChannel">,
  self: SelfChannelState,
  queuedSelfTags: ReadonlyArray<Hex>,
): Result<SelfMessage, CryptoNotLoadedError> =>
  nextMessageNumber(bag.selfChannel, queuedSelfTags, self.nextMessage).map((messageNumber) => ({
    messageNumber,
    self: { nextMessage: messageNumber + 1 },
  }));
