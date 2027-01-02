import { encodeViewKey } from "@ghostbags/crypto";
import type { Bag, InvalidViewKeyError, ViewKey } from "@ghostbags/crypto";
import type { Result } from "better-result";
import type { BagState } from "../bag/bag-state.ts";
import { checkBagState } from "../bag/check-bag-state.ts";
import type { BagStateMismatchError } from "../errors/bag-state-mismatch-error.ts";
import { throwOnErrorSync } from "../shell/throw-on-error.ts";

export type ExportViewKeyErrorType = BagStateMismatchError | InvalidViewKeyError;

const viewKeyOf = (bag: Bag, state: BagState): ViewKey => ({
  chainId: state.chainId,
  pool: state.pool,
  owner: bag.owner,
  selfChannel: bag.selfChannel,
  channels: {
    self: state.channels.self,
    inbound: state.channels.inbound,
    outbound: state.channels.outbound,
  },
  notes: state.notes.map((note) => ({ commitment: note.commitment, nullifier: note.nullifier })),
});

const exportViewKeyResult = (bag: Bag, state: BagState): Result<string, ExportViewKeyErrorType> =>
  checkBagState(state, {
    chainId: state.chainId,
    pool: state.pool,
    owner: bag.owner,
    action: "View key",
    hint: "Pass the state that scanBag gave for this Bag.",
  }).andThen((checked) => encodeViewKey(viewKeyOf(bag, checked)));

export const exportViewKey: (bag: Bag, state: BagState) => string =
  throwOnErrorSync(exportViewKeyResult);
