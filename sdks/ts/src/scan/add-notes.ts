import { appendToFrontier, channelTagWindow, openChannelNote } from "@ghostbags/crypto";
import type { CryptoNotLoadedError, NoteFrontier } from "@ghostbags/crypto";
import { Result } from "better-result";
import { bytesToHex, hexToBytes } from "viem";
import type { Hex } from "viem";
import type { BagNote, BagState } from "../bag/bag-state.ts";
import { InvalidIndexerNotesError } from "../errors/invalid-indexer-notes-error.ts";
import type { IndexedNote } from "../services/get-notes.ts";

export const MESSAGE_LOOKAHEAD = 256;

const TAGGED_MEMO_FORMAT = 0x11;
const TAGGED_MEMO_LENGTH = 101;
const TAG_END = 17;

export type ScanKeys = {
  readonly owner: string;
  readonly selfChannel: string;
  readonly nullifierOf: (commitment: string) => Result<string, CryptoNotLoadedError>;
};

export type FoundNote = Omit<BagNote, "token" | "spent">;

export type AddedNotes = {
  readonly tree: NoteFrontier;
  readonly nextMessage: number;
  readonly found: ReadonlyArray<FoundNote>;
};

export type AddNotesError = CryptoNotLoadedError | InvalidIndexerNotesError;

const bare = (hex: Hex): string => hex.slice(2);

const memoTag = (memo: Uint8Array): Hex | undefined =>
  memo.length === TAGGED_MEMO_LENGTH && memo[0] === TAGGED_MEMO_FORMAT
    ? bytesToHex(memo.slice(1, TAG_END))
    : undefined;

const notALeaf = (error: { readonly message: string }): InvalidIndexerNotesError =>
  new InvalidIndexerNotesError({
    reason: "page",
    message: `The indexer gave a note commitment that cannot be a leaf of the note tree: ${error.message} Use another indexer.`,
  });

type MessageTags = {
  readonly tags: Readonly<Record<Hex, number>>;
  readonly end: number;
};

const NO_TAGS: MessageTags = { tags: {}, end: 1 };

const coverMessages = (
  channel: string,
  window: MessageTags,
  nextMessage: number,
): Result<MessageTags, CryptoNotLoadedError> => {
  if (window.end >= nextMessage + MESSAGE_LOOKAHEAD) {
    return Result.ok(window);
  }
  const end = nextMessage + 2 * MESSAGE_LOOKAHEAD;
  return channelTagWindow(channel, window.end, end - window.end).map((tags) => ({
    tags: {
      ...window.tags,
      ...Object.fromEntries(tags.map((tag, at) => [tag, window.end + at])),
    },
    end,
  }));
};

export const addNotes = (
  state: BagState,
  notes: ReadonlyArray<IndexedNote>,
  keys: ScanKeys,
): Result<AddedNotes, AddNotesError> =>
  Result.gen(function* () {
    const tree = yield* appendToFrontier(
      state.tree,
      notes.map((note) => bare(note.commitment)),
    ).mapError((error) => (error._tag === "CryptoNotLoadedError" ? error : notALeaf(error)));
    const known = new Set(state.notes.map((note) => note.nullifier));
    let window = NO_TAGS;
    const found: Array<FoundNote> = [];
    let nextMessage = state.channels.self.nextMessage;
    for (const note of notes) {
      window = yield* coverMessages(keys.selfChannel, window, nextMessage);
      const memo = hexToBytes(note.memo);
      const tag = memoTag(memo);
      const messageNumber = tag === undefined ? undefined : window.tags[tag];
      if (messageNumber === undefined) {
        continue;
      }
      nextMessage = Math.max(nextMessage, messageNumber + 1);
      const commitment = bare(note.commitment);
      const opened = yield* openChannelNote({
        owner: keys.owner,
        channel: keys.selfChannel,
        messageNumber,
        memo,
        commitment,
      });
      if (opened.status !== "opened") {
        continue;
      }
      const nullifier: Hex = `0x${yield* keys.nullifierOf(commitment)}`;
      if (known.has(nullifier)) {
        continue;
      }
      known.add(nullifier);
      found.push({
        leafIndex: note.leafIndex,
        commitment: note.commitment,
        nullifier,
        asset: opened.note.asset,
        value: opened.note.value,
        blinding: opened.note.blinding,
        channel: "self",
        messageNumber,
        blockNumber: note.blockNumber,
        transactionHash: note.transactionHash,
      });
    }
    return Result.ok({ tree, nextMessage, found });
  });
