import type { Address } from "../chains/types.ts";
import type { BagState } from "./bag-state.ts";

export const bagBalance = (state: BagState, token: Address): bigint =>
  state.notes
    .filter((note) => !note.spent && note.token.toLowerCase() === token.toLowerCase())
    .reduce((total, note) => total + note.value, 0n);
