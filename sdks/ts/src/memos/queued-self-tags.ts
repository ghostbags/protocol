import { channelTagWindow } from "@ghostbags/crypto";
import type { Bag, CryptoNotLoadedError } from "@ghostbags/crypto";
import { Result } from "better-result";
import type { Hex } from "viem";
import type { BagState, SelfChannelState, ShieldMemoCursor } from "../bag/bag-state.ts";
import type { GhostClientData } from "../client/create-ghost-client.ts";
import type { ServiceNotConfiguredError } from "../errors/service-not-configured-error.ts";
import { getShieldMemos } from "../services/get-shield-memos.ts";
import type { GetShieldMemosError } from "../services/get-shield-memos.ts";
import { indexerOf } from "../services/indexer-of.ts";

export type QueuedSelfTags = {
  readonly tags: ReadonlyArray<Hex>;
  readonly next: bigint;
};

export type QueuedSelfTagsError = GetShieldMemosError | ServiceNotConfiguredError;

const TAG_START = 4;
const TAG_END = 36;
const KEPT_WINDOW = 256;
const FIRST_SHIELD_ID = 1n;

const memoTag = (memo: Hex): Hex => `0x${memo.slice(TAG_START, TAG_END).toLowerCase()}`;

export const queuedSelfTags = async (
  client: GhostClientData,
  state: BagState,
): Promise<Result<QueuedSelfTags, QueuedSelfTagsError>> =>
  Result.gen(async function* () {
    const indexer = yield* indexerOf(client);
    const cursor = state.shieldMemos;
    const read = yield* Result.await(getShieldMemos(indexer, cursor?.next ?? FIRST_SHIELD_ID));
    return Result.ok({
      tags: [...(cursor?.selfTags ?? []), ...read.memos.map(memoTag)],
      next: read.next,
    });
  });

export const shieldMemoCursor = (
  bag: Pick<Bag, "selfChannel">,
  self: SelfChannelState,
  queued: QueuedSelfTags,
): Result<ShieldMemoCursor, CryptoNotLoadedError> =>
  channelTagWindow(bag.selfChannel, self.nextMessage, KEPT_WINDOW).map((window) => {
    const ahead = new Set(window.map((tag) => tag.toLowerCase()));
    return {
      next: queued.next,
      selfTags: [...new Set(queued.tags.filter((tag) => ahead.has(tag)))],
    };
  });
