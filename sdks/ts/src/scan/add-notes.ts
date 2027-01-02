import {
  appendToFrontier,
  channelTagWindow,
  handshakeOutgoingTag,
  isHandshakeMemo,
  isTaggedMemo,
  openChannelNote,
  openHandshakeNote,
} from "@ghostbags/crypto";
import type {
  CryptoNotLoadedError,
  NoteFrontier,
  OpenedHandshakeMemo,
  SentHandshake,
} from "@ghostbags/crypto";
import { Result } from "better-result";
import { bytesToHex, hexToBytes } from "viem";
import type { Hex } from "viem";
import type {
  BagChannels,
  BagNote,
  BagState,
  NoteChannel,
  OpenOutboundChannel,
  OutboundChannel,
} from "../bag/bag-state.ts";
import { InvalidIndexerNotesError } from "../errors/invalid-indexer-notes-error.ts";
import type { IndexedNote } from "../services/get-notes.ts";

export const MESSAGE_LOOKAHEAD = 256;

export const OUTGOING_LOOKAHEAD = 64;

const TAG_END = 17;

export type HandshakeKeys = {
  readonly open: (
    memo: Uint8Array,
    commitment: string,
  ) => Result<OpenedHandshakeMemo, CryptoNotLoadedError>;
  readonly outgoingTag: (outgoingIndex: number) => Result<Hex, CryptoNotLoadedError>;
  readonly openSent: (
    outgoingIndex: number,
    memo: Uint8Array,
  ) => Result<SentHandshake | undefined, CryptoNotLoadedError>;
};

export type ScanKeys = {
  readonly owner: string;
  readonly selfChannel: string;
  readonly handshakes?: HandshakeKeys;
};

export type ScanPosition = Pick<BagState, "tree" | "channels"> & {
  readonly notes: ReadonlyArray<{ readonly commitment: Hex }>;
};

export type FoundNote = Omit<BagNote, "token" | "spent" | "nullifier">;

export type FoundSentNote = FoundNote & { readonly receiver: string };

export type AddedNotes = {
  readonly tree: NoteFrontier;
  readonly channels: BagChannels;
  readonly found: ReadonlyArray<FoundNote>;
  readonly sent: ReadonlyArray<FoundSentNote>;
};

export type AddNotesError = CryptoNotLoadedError | InvalidIndexerNotesError;

type ChannelRef =
  | { readonly kind: "self" }
  | { readonly kind: "inbound"; readonly channel: Hex }
  | { readonly kind: "outbound"; readonly channel: Hex; readonly receiver: string };

type WatchedChannel = {
  readonly ref: ChannelRef;
  readonly key: string;
  readonly nextMessage: number;
};

type MessageTags = {
  readonly tags: Readonly<Record<Hex, number>>;
  readonly end: number;
};

type TagMatch = {
  readonly ref: ChannelRef;
  readonly key: string;
  readonly messageNumber: number;
};

type OpenedNote = {
  readonly channel: NoteChannel;
  readonly messageNumber: number;
  readonly note: { readonly value: bigint; readonly asset: number; readonly blinding: string };
  readonly receiver?: string;
};

type NoteStep = {
  readonly channels: BagChannels;
  readonly opened: OpenedNote | undefined;
};

const NO_TAGS: MessageTags = { tags: {}, end: 1 };

const bare = (hex: Hex): string => hex.slice(2);

const memoTag = (memo: Uint8Array): Hex => bytesToHex(memo.slice(1, TAG_END));

const notALeaf = (error: { readonly message: string }): InvalidIndexerNotesError =>
  new InvalidIndexerNotesError({
    reason: "page",
    message: `The indexer gave a note commitment that cannot be a leaf of the note tree: ${error.message} Use another indexer.`,
  });

const coverMessages = (
  channel: string,
  tagWindow: MessageTags,
  nextMessage: number,
): Result<MessageTags, CryptoNotLoadedError> => {
  if (tagWindow.end >= nextMessage + MESSAGE_LOOKAHEAD) {
    return Result.ok(tagWindow);
  }
  const end = nextMessage + 2 * MESSAGE_LOOKAHEAD;
  return channelTagWindow(channel, tagWindow.end, end - tagWindow.end).map((tags) => ({
    tags: {
      ...tagWindow.tags,
      ...Object.fromEntries(tags.map((tag, at) => [tag, tagWindow.end + at])),
    },
    end,
  }));
};

const watchedChannels = (
  channels: BagChannels,
  selfChannel: string,
): ReadonlyArray<WatchedChannel> => [
  { ref: { kind: "self" }, key: selfChannel, nextMessage: channels.self.nextMessage },
  ...channels.inbound.map((inbound): WatchedChannel => ({
    ref: { kind: "inbound", channel: inbound.channel },
    key: bare(inbound.channel),
    nextMessage: inbound.nextMessage,
  })),
  ...channels.outbound.flatMap((outbound): ReadonlyArray<WatchedChannel> =>
    outbound.status === "open"
      ? [
          {
            ref: { kind: "outbound", channel: outbound.channel, receiver: outbound.receiver },
            key: bare(outbound.channel),
            nextMessage: outbound.nextMessage,
          },
        ]
      : [],
  ),
];

const afterMessage = (nextMessage: number, messageNumber: number): number =>
  Math.max(nextMessage, messageNumber + 1);

const advanceChannel = (channels: BagChannels, match: TagMatch): BagChannels => {
  const { ref, messageNumber } = match;
  switch (ref.kind) {
    case "self":
      return {
        ...channels,
        self: { nextMessage: afterMessage(channels.self.nextMessage, messageNumber) },
      };
    case "inbound":
      return {
        ...channels,
        inbound: channels.inbound.map((inbound) =>
          inbound.channel === ref.channel
            ? { ...inbound, nextMessage: afterMessage(inbound.nextMessage, messageNumber) }
            : inbound,
        ),
      };
    case "outbound":
      return {
        ...channels,
        outbound: channels.outbound.map((outbound) =>
          outbound.status === "open" && outbound.channel === ref.channel
            ? { ...outbound, nextMessage: afterMessage(outbound.nextMessage, messageNumber) }
            : outbound,
        ),
      };
    default: {
      const unreachable: never = ref;
      return unreachable;
    }
  }
};

const addInbound = (channels: BagChannels, channel: Hex, leafIndex: number): BagChannels =>
  channels.inbound.some((inbound) => inbound.channel === channel)
    ? channels
    : {
        ...channels,
        inbound: [...channels.inbound, { channel, nextMessage: 1, openedAt: leafIndex }],
      };

const openOutbound = (
  channels: BagChannels,
  sent: SentHandshake,
  outgoingIndex: number,
  leafIndex: number,
): BagChannels => {
  const channel: Hex = `0x${sent.channel}`;
  const known = channels.outbound.find((outbound) => outbound.channel === channel);
  const opened: OpenOutboundChannel = {
    status: "open",
    receiver: sent.receiver,
    channel,
    outgoingIndex,
    nextMessage: known?.status === "open" ? known.nextMessage : 1,
    openedAt: known?.status === "open" ? known.openedAt : leafIndex,
  };
  return {
    ...channels,
    outbound:
      known === undefined
        ? [...channels.outbound, opened]
        : channels.outbound.map((outbound) => (outbound === known ? opened : outbound)),
    nextOutgoingIndex: Math.max(channels.nextOutgoingIndex, outgoingIndex + 1),
  };
};

const confirmOutbound = (
  channels: BagChannels,
  sent: OutboundChannel,
  leafIndex: number,
): BagChannels =>
  sent.status === "open"
    ? channels
    : {
        ...channels,
        outbound: channels.outbound.map((outbound) =>
          outbound === sent
            ? { ...sent, status: "open", nextMessage: 1, openedAt: leafIndex }
            : outbound,
        ),
      };

const noteChannelOf = (ref: ChannelRef): NoteChannel =>
  ref.kind === "self" ? "self" : ref.channel;

export const addNotes = (
  state: ScanPosition,
  notes: ReadonlyArray<IndexedNote>,
  keys: ScanKeys,
): Result<AddedNotes, AddNotesError> =>
  Result.gen(function* () {
    const tree = yield* appendToFrontier(
      state.tree,
      notes.map((note) => bare(note.commitment)),
    ).mapError((error) => (error._tag === "CryptoNotLoadedError" ? error : notALeaf(error)));
    const windows = new Map<string, MessageTags>();
    let outgoing: MessageTags = { tags: {}, end: 0 };
    let channels = state.channels;

    const findTag = function* (tag: Hex) {
      for (const watched of watchedChannels(channels, keys.selfChannel)) {
        const window = yield* coverMessages(
          watched.key,
          windows.get(watched.key) ?? NO_TAGS,
          watched.nextMessage,
        );
        windows.set(watched.key, window);
        const messageNumber = window.tags[tag];
        if (messageNumber !== undefined) {
          return { ref: watched.ref, key: watched.key, messageNumber };
        }
      }
      return undefined;
    };

    const findOutgoingIndex = function* (handshakes: HandshakeKeys, tag: Hex) {
      const end = channels.nextOutgoingIndex + OUTGOING_LOOKAHEAD;
      for (let index = outgoing.end; index < end; index += 1) {
        const indexTag = yield* handshakes.outgoingTag(index);
        outgoing = { tags: { ...outgoing.tags, [indexTag]: index }, end: index + 1 };
      }
      return outgoing.tags[tag];
    };

    const stepTagged = function* (memo: Uint8Array, commitment: string) {
      const match = yield* findTag(memoTag(memo));
      if (match === undefined) {
        return { channels, opened: undefined };
      }
      const advanced = advanceChannel(channels, match);
      const receiver = match.ref.kind === "outbound" ? match.ref.receiver : undefined;
      const opened = yield* openChannelNote({
        owner: receiver ?? keys.owner,
        channel: match.key,
        messageNumber: match.messageNumber,
        memo,
        commitment,
      });
      return {
        channels: advanced,
        opened:
          opened.status === "opened"
            ? {
                channel: noteChannelOf(match.ref),
                messageNumber: match.messageNumber,
                note: opened.note,
                ...(receiver === undefined ? null : { receiver }),
              }
            : undefined,
      };
    };

    const stepSent = function* (handshakes: HandshakeKeys, memo: Uint8Array, leafIndex: number) {
      const tag = handshakeOutgoingTag(memo);
      const outgoingIndex =
        tag === undefined ? undefined : yield* findOutgoingIndex(handshakes, tag);
      const sent =
        outgoingIndex === undefined ? undefined : yield* handshakes.openSent(outgoingIndex, memo);
      return sent === undefined || outgoingIndex === undefined
        ? channels
        : openOutbound(channels, sent, outgoingIndex, leafIndex);
    };

    const stepHandshake = function* (
      handshakes: HandshakeKeys,
      memo: Uint8Array,
      commitment: string,
      leafIndex: number,
    ) {
      const received = yield* handshakes.open(memo, commitment);
      switch (received.status) {
        case "opened": {
          const channel: Hex = `0x${received.channel}`;
          return {
            channels: addInbound(channels, channel, leafIndex),
            opened: { channel, messageNumber: 0, note: received.note },
          };
        }
        case "wrong-commitment":
          return { channels, opened: undefined };
        case "not-opened":
          return { channels: yield* stepSent(handshakes, memo, leafIndex), opened: undefined };
        default: {
          const unreachable: never = received;
          return unreachable;
        }
      }
    };

    const stepKnownHandshake = function* (memo: Uint8Array, commitment: string, leafIndex: number) {
      for (const inbound of channels.inbound) {
        const received = yield* openHandshakeNote({
          owner: keys.owner,
          channel: bare(inbound.channel),
          memo,
          commitment,
        });
        if (received.status !== "not-opened") {
          return {
            channels,
            opened:
              received.status === "opened"
                ? { channel: inbound.channel, messageNumber: 0, note: received.note }
                : undefined,
          };
        }
      }
      for (const outbound of channels.outbound) {
        const sent = yield* openHandshakeNote({
          owner: outbound.receiver,
          channel: bare(outbound.channel),
          memo,
          commitment,
        });
        if (sent.status === "opened") {
          return {
            channels: confirmOutbound(channels, outbound, leafIndex),
            opened: {
              channel: outbound.channel,
              messageNumber: 0,
              note: sent.note,
              receiver: outbound.receiver,
            },
          };
        }
        if (sent.status === "wrong-commitment") {
          return { channels, opened: undefined };
        }
      }
      return { channels, opened: undefined };
    };

    const step = function* (note: IndexedNote) {
      const memo = hexToBytes(note.memo);
      const commitment = bare(note.commitment);
      if (isTaggedMemo(memo)) {
        return yield* stepTagged(memo, commitment);
      }
      if (!isHandshakeMemo(memo)) {
        return { channels, opened: undefined };
      }
      if (keys.handshakes === undefined) {
        return yield* stepKnownHandshake(memo, commitment, note.leafIndex);
      }
      return yield* stepHandshake(keys.handshakes, memo, commitment, note.leafIndex);
    };

    const known = new Set(state.notes.map((note) => note.commitment.toLowerCase()));
    const found: Array<FoundNote> = [];
    const sent: Array<FoundSentNote> = [];
    for (const note of notes) {
      const result: NoteStep = yield* step(note);
      channels = result.channels;
      const commitment = note.commitment.toLowerCase();
      if (result.opened === undefined || known.has(commitment)) {
        continue;
      }
      known.add(commitment);
      const foundNote: FoundNote = {
        leafIndex: note.leafIndex,
        commitment: note.commitment,
        asset: result.opened.note.asset,
        value: result.opened.note.value,
        blinding: result.opened.note.blinding,
        channel: result.opened.channel,
        messageNumber: result.opened.messageNumber,
        blockNumber: note.blockNumber,
        transactionHash: note.transactionHash,
      };
      if (result.opened.receiver === undefined) {
        found.push(foundNote);
      } else {
        sent.push({ ...foundNote, receiver: result.opened.receiver });
      }
    }
    return Result.ok({ tree, channels, found, sent });
  });
