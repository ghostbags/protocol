import { Result } from "better-result";
import type { Address } from "../chains/types.ts";
import { BagStateMismatchError } from "../errors/bag-state-mismatch-error.ts";
import type { BagState } from "./bag-state.ts";

export type BagStateOwner = {
  readonly chainId: number;
  readonly pool: Address;
  readonly owner: string;
  readonly action: string;
  readonly hint: string;
};

const mismatch = (
  expected: BagStateOwner,
  field: BagStateMismatchError["field"],
  found: string,
  wanted: string,
) =>
  new BagStateMismatchError({
    field,
    message: `The Bag state has ${field} ${found}, but this ${expected.action} is for ${field} ${wanted}. ${expected.hint}`,
  });

export const checkBagState = <State extends Pick<BagState, "chainId" | "pool" | "owner">>(
  state: State,
  expected: BagStateOwner,
): Result<State, BagStateMismatchError> => {
  if (state.chainId !== expected.chainId) {
    return Result.err(
      mismatch(expected, "chainId", String(state.chainId), String(expected.chainId)),
    );
  }
  if (state.pool.toLowerCase() !== expected.pool.toLowerCase()) {
    return Result.err(mismatch(expected, "pool", state.pool, expected.pool));
  }
  return state.owner === expected.owner
    ? Result.ok(state)
    : Result.err(mismatch(expected, "owner", "of another Bag", "of this Bag"));
};
