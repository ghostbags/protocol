import { channelTagWindow, nextMessageNumber } from "@ghostbags/crypto";
import type { Bag, CryptoNotLoadedError } from "@ghostbags/crypto";
import { Result } from "better-result";
import type { Hex } from "viem";
import type { BagState } from "../bag/bag-state.ts";
import type { ChainContract } from "../chains/types.ts";
import type { GhostClientData } from "../client/create-ghost-client.ts";
import type { ChainError } from "../errors/to-chain-error.ts";
import { shieldMemoTags } from "../pool/shield-memo-tags.ts";

export type SelfMessages = {
  readonly change: number;
  readonly payment: number;
};

const usedBelow = (
  bag: Bag,
  nextMessage: number,
): Result<ReadonlyArray<Hex>, CryptoNotLoadedError> =>
  nextMessage > 1 ? channelTagWindow(bag.selfChannel, 1, nextMessage - 1) : Result.ok([]);

const freeAfter = (
  bag: Bag,
  used: ReadonlyArray<Hex>,
): Result<{ readonly number: number; readonly used: ReadonlyArray<Hex> }, CryptoNotLoadedError> =>
  Result.gen(function* () {
    const number = yield* nextMessageNumber(bag.selfChannel, used);
    const tags = yield* channelTagWindow(bag.selfChannel, number, 1);
    return Result.ok({ number, used: [...used, ...tags] });
  });

export const freeSelfMessages = async (
  client: GhostClientData,
  pool: ChainContract,
  bag: Bag,
  state: BagState,
): Promise<Result<SelfMessages, ChainError | CryptoNotLoadedError>> =>
  Result.gen(async function* () {
    const queued = yield* Result.await(shieldMemoTags(client, pool));
    const below = yield* usedBelow(bag, state.channels.self.nextMessage);
    const change = yield* freeAfter(bag, [...queued, ...below]);
    const payment = yield* freeAfter(bag, change.used);
    return Result.ok({ change: change.number, payment: payment.number });
  });
