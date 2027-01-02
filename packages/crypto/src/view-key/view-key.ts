import { base64urlnopad } from "@scure/base";
import { Result, TaggedError } from "better-result";
import { bytesToHex, concatBytes, hexToBytes, isAddress } from "viem";
import { DIGEST_BYTES, isDigest } from "../field/digest.ts";
import type { Hex } from "../vectors/file.ts";

export const VIEW_KEY_VERSION = 1;

export const VIEW_KEY_PREFIX = `gbview${VIEW_KEY_VERSION}.`;

export const CHANNEL_KEY_BYTES = 32;

const ADDRESS_BYTES = 20;
const U32_LIMIT = 2 ** 32;
const PENDING_STATUS = 0;
const OPEN_STATUS = 1;
const PREFIX_PATTERN = /^gbview([1-9][0-9]*)\.([A-Za-z0-9_-]*)$/;
const CHANNEL_PATTERN = /^0x[0-9a-f]{64}$/;
const BARE_CHANNEL_PATTERN = /^[0-9a-f]{64}$/;

export type ViewKeyInboundChannel = {
  readonly channel: Hex;
  readonly nextMessage: number;
  readonly openedAt: number;
};

export type ViewKeyPendingOutboundChannel = {
  readonly status: "pending";
  readonly receiver: string;
  readonly channel: Hex;
  readonly outgoingIndex: number;
};

export type ViewKeyOpenOutboundChannel = {
  readonly status: "open";
  readonly receiver: string;
  readonly channel: Hex;
  readonly outgoingIndex: number;
  readonly nextMessage: number;
  readonly openedAt: number;
};

export type ViewKeyOutboundChannel = ViewKeyPendingOutboundChannel | ViewKeyOpenOutboundChannel;

const STATUS_BY_BYTE: ReadonlyArray<ViewKeyOutboundChannel["status"]> = ["pending", "open"];

export type ViewKeyChannels = {
  readonly self: { readonly nextMessage: number };
  readonly inbound: ReadonlyArray<ViewKeyInboundChannel>;
  readonly outbound: ReadonlyArray<ViewKeyOutboundChannel>;
};

export type ViewKeyNote = {
  readonly commitment: Hex;
  readonly nullifier: Hex;
};

export type ViewKey = {
  readonly chainId: number;
  readonly pool: Hex;
  readonly owner: string;
  readonly selfChannel: string;
  readonly channels: ViewKeyChannels;
  readonly notes: ReadonlyArray<ViewKeyNote>;
};

export type InvalidViewKeyReason = "format" | "version" | "length" | "field";

export class InvalidViewKeyError extends TaggedError("InvalidViewKeyError")<{
  reason: InvalidViewKeyReason;
  message: string;
}> {}

const badField = (field: string, expected: string): InvalidViewKeyError =>
  new InvalidViewKeyError({
    reason: "field",
    message: `The "${field}" field of the View key must be ${expected}.`,
  });

const checked = <T>(
  ok: boolean,
  value: T,
  field: string,
  expected: string,
): Result<T, InvalidViewKeyError> =>
  ok ? Result.ok(value) : Result.err(badField(field, expected));

const isCount = (value: number): boolean =>
  Number.isSafeInteger(value) && value >= 0 && value < U32_LIMIT;

const isCounter = (value: number): boolean => isCount(value) && value >= 1;

const u32 = (value: number): Uint8Array => {
  const bytes = new Uint8Array(4);
  new DataView(bytes.buffer).setUint32(0, value);
  return bytes;
};

const u64 = (value: number): Uint8Array => {
  const bytes = new Uint8Array(8);
  new DataView(bytes.buffer).setBigUint64(0, BigInt(value));
  return bytes;
};

const digestBytes = (field: string, value: string): Result<Uint8Array, InvalidViewKeyError> =>
  checked(
    isDigest(value),
    value,
    field,
    "a canonical 48-byte digest (96 lowercase hex digits)",
  ).map((digest) => hexToBytes(`0x${digest}`));

const prefixedDigestBytes = (field: string, value: Hex): Result<Uint8Array, InvalidViewKeyError> =>
  digestBytes(field, value.startsWith("0x") ? value.slice(2) : "");

const channelBytes = (field: string, value: Hex): Result<Uint8Array, InvalidViewKeyError> =>
  checked(CHANNEL_PATTERN.test(value), value, field, "a 0x-prefixed 32-byte channel key").map(
    hexToBytes,
  );

const counterBytes = (field: string, value: number): Result<Uint8Array, InvalidViewKeyError> =>
  checked(isCounter(value), value, field, "a whole number from 1 to 2^32 - 1").map(u32);

const indexBytes = (field: string, value: number): Result<Uint8Array, InvalidViewKeyError> =>
  checked(isCount(value), value, field, "a whole number from 0 to 2^32 - 1").map(u32);

const countBytes = (field: string, items: ReadonlyArray<unknown>) =>
  indexBytes(`${field}.length`, items.length);

const encodeInbound = (
  inbound: ViewKeyInboundChannel,
  at: number,
): Result<Uint8Array, InvalidViewKeyError> =>
  Result.all([
    channelBytes(`channels.inbound[${at}].channel`, inbound.channel),
    counterBytes(`channels.inbound[${at}].nextMessage`, inbound.nextMessage),
    indexBytes(`channels.inbound[${at}].openedAt`, inbound.openedAt),
  ]).map((parts) => concatBytes(parts));

const encodeOutbound = (
  outbound: ViewKeyOutboundChannel,
  at: number,
): Result<Uint8Array, InvalidViewKeyError> => {
  const field = `channels.outbound[${at}]`;
  const common = [
    digestBytes(`${field}.receiver`, outbound.receiver),
    channelBytes(`${field}.channel`, outbound.channel),
    indexBytes(`${field}.outgoingIndex`, outbound.outgoingIndex),
  ];
  switch (outbound.status) {
    case "pending":
      return Result.all([Result.ok(Uint8Array.of(PENDING_STATUS)), ...common]).map((parts) =>
        concatBytes(parts),
      );
    case "open":
      return Result.all([
        Result.ok(Uint8Array.of(OPEN_STATUS)),
        ...common,
        counterBytes(`${field}.nextMessage`, outbound.nextMessage),
        indexBytes(`${field}.openedAt`, outbound.openedAt),
      ]).map((parts) => concatBytes(parts));
    default: {
      const unreachable: never = outbound;
      return unreachable;
    }
  }
};

const encodeNote = (note: ViewKeyNote, at: number): Result<Uint8Array, InvalidViewKeyError> =>
  Result.all([
    prefixedDigestBytes(`notes[${at}].commitment`, note.commitment),
    prefixedDigestBytes(`notes[${at}].nullifier`, note.nullifier),
  ]).map((parts) => concatBytes(parts));

const listBytes = <T>(
  field: string,
  items: ReadonlyArray<T>,
  encode: (item: T, at: number) => Result<Uint8Array, InvalidViewKeyError>,
): Result<Uint8Array, InvalidViewKeyError> =>
  Result.all([countBytes(field, items), ...items.map(encode)]).map((parts) => concatBytes(parts));

const viewKeyBytes = (viewKey: ViewKey): Result<Uint8Array, InvalidViewKeyError> =>
  Result.all([
    checked(
      Number.isSafeInteger(viewKey.chainId) && viewKey.chainId >= 1,
      viewKey.chainId,
      "chainId",
      "a chain id from 1 to 2^53 - 1",
    ).map(u64),
    checked(
      isAddress(viewKey.pool, { strict: false }),
      viewKey.pool,
      "pool",
      "a 20-byte address",
    ).map(hexToBytes),
    digestBytes("owner", viewKey.owner),
    checked(
      BARE_CHANNEL_PATTERN.test(viewKey.selfChannel),
      viewKey.selfChannel,
      "selfChannel",
      "a 32-byte channel key (64 lowercase hex digits)",
    ).map((channel) => hexToBytes(`0x${channel}`)),
    counterBytes("channels.self.nextMessage", viewKey.channels.self.nextMessage),
    listBytes("channels.inbound", viewKey.channels.inbound, encodeInbound),
    listBytes("channels.outbound", viewKey.channels.outbound, encodeOutbound),
    listBytes("notes", viewKey.notes, encodeNote),
  ]).map((parts) => concatBytes(parts));

export const encodeViewKey = (viewKey: ViewKey): Result<string, InvalidViewKeyError> =>
  viewKeyBytes(viewKey).map((bytes) => `${VIEW_KEY_PREFIX}${base64urlnopad.encode(bytes)}`);

const formatError = (): InvalidViewKeyError =>
  new InvalidViewKeyError({
    reason: "format",
    message: `A View key is "${VIEW_KEY_PREFIX}" followed by URL-safe base64 with no padding. Copy the whole View key again.`,
  });

const versionError = (version: string): InvalidViewKeyError =>
  new InvalidViewKeyError({
    reason: "version",
    message: `The View key has version ${version}, but this SDK reads only version ${VIEW_KEY_VERSION}. Use a newer SDK.`,
  });

const lengthError = (): InvalidViewKeyError =>
  new InvalidViewKeyError({
    reason: "length",
    message:
      "The View key has too few or too many bytes for the fields it lists. Copy the whole View key again.",
  });

const bodyOf = (text: string): Result<string, InvalidViewKeyError> => {
  const match = PREFIX_PATTERN.exec(text);
  const version = match?.[1];
  const body = match?.[2];
  if (version === undefined || body === undefined) {
    return Result.err(formatError());
  }
  return version === String(VIEW_KEY_VERSION) ? Result.ok(body) : Result.err(versionError(version));
};

const base64Bytes = (body: string): Result<Uint8Array, InvalidViewKeyError> =>
  Result.try({ try: () => base64urlnopad.decode(body), catch: formatError }).andThen((bytes) =>
    base64urlnopad.encode(bytes) === body ? Result.ok(bytes) : Result.err(formatError()),
  );

type Cursor = { readonly bytes: Uint8Array; readonly offset: number };

type Read<T> = Result<readonly [T, Cursor], InvalidViewKeyError>;

const take = (cursor: Cursor, length: number): Read<Uint8Array> =>
  cursor.offset + length > cursor.bytes.length
    ? Result.err(lengthError())
    : Result.ok([
        cursor.bytes.slice(cursor.offset, cursor.offset + length),
        { bytes: cursor.bytes, offset: cursor.offset + length },
      ]);

const then = <T, U>(read: Read<T>, next: (value: T) => Result<U, InvalidViewKeyError>): Read<U> =>
  read.andThen(([value, rest]) => next(value).map((result) => [result, rest] as const));

const readU32 = (cursor: Cursor): Read<number> =>
  then(take(cursor, 4), (bytes) => Result.ok(new DataView(bytes.buffer).getUint32(0)));

const readCounter = (cursor: Cursor, field: string): Read<number> =>
  then(readU32(cursor), (value) =>
    checked(value >= 1, value, field, "a whole number from 1 to 2^32 - 1"),
  );

const readDigest = (cursor: Cursor, field: string): Read<string> =>
  then(take(cursor, DIGEST_BYTES), (bytes) =>
    checked(
      isDigest(bytesToHex(bytes).slice(2)),
      bytesToHex(bytes).slice(2),
      field,
      "a canonical 48-byte digest",
    ),
  );

const readChannel = (cursor: Cursor): Read<Hex> =>
  then(take(cursor, CHANNEL_KEY_BYTES), (bytes) => Result.ok(bytesToHex(bytes)));

const readAddress = (cursor: Cursor): Read<Hex> =>
  then(take(cursor, ADDRESS_BYTES), (bytes) => Result.ok(bytesToHex(bytes)));

const readChainId = (cursor: Cursor): Read<number> =>
  then(take(cursor, 8), (bytes) => {
    const value = new DataView(bytes.buffer).getBigUint64(0);
    return checked(
      value >= 1n && value <= BigInt(Number.MAX_SAFE_INTEGER),
      Number(value),
      "chainId",
      "a chain id from 1 to 2^53 - 1",
    );
  });

const readList = <T>(
  start: Cursor,
  readItem: (cursor: Cursor, at: number) => Read<T>,
): Read<ReadonlyArray<T>> =>
  Result.gen(function* () {
    const [count, afterCount] = yield* readU32(start);
    const items: Array<T> = [];
    let cursor = afterCount;
    for (let at = 0; at < count; at += 1) {
      const [item, rest] = yield* readItem(cursor, at);
      items.push(item);
      cursor = rest;
    }
    return Result.ok([items, cursor] as const);
  });

const readInbound = (start: Cursor, at: number): Read<ViewKeyInboundChannel> =>
  Result.gen(function* () {
    const [channel, afterChannel] = yield* readChannel(start);
    const [nextMessage, afterNext] = yield* readCounter(
      afterChannel,
      `channels.inbound[${at}].nextMessage`,
    );
    const [openedAt, rest] = yield* readU32(afterNext);
    return Result.ok([{ channel, nextMessage, openedAt }, rest] as const);
  });

type OutboundStatus = ViewKeyOutboundChannel["status"];

const readStatus = (cursor: Cursor, at: number): Read<OutboundStatus> =>
  then(take(cursor, 1), (bytes) => {
    const status = STATUS_BY_BYTE[bytes[0] ?? OPEN_STATUS + 1];
    return status === undefined
      ? Result.err(badField(`channels.outbound[${at}].status`, "0 (pending) or 1 (open)"))
      : Result.ok(status);
  });

const readOutbound = (start: Cursor, at: number): Read<ViewKeyOutboundChannel> =>
  Result.gen(function* () {
    const [status, afterStatus] = yield* readStatus(start, at);
    const [receiver, afterReceiver] = yield* readDigest(
      afterStatus,
      `channels.outbound[${at}].receiver`,
    );
    const [channel, afterChannel] = yield* readChannel(afterReceiver);
    const [outgoingIndex, afterIndex] = yield* readU32(afterChannel);
    if (status === "pending") {
      const pending: ViewKeyOutboundChannel = { status, receiver, channel, outgoingIndex };
      return Result.ok([pending, afterIndex] as const);
    }
    const [nextMessage, afterNext] = yield* readCounter(
      afterIndex,
      `channels.outbound[${at}].nextMessage`,
    );
    const [openedAt, rest] = yield* readU32(afterNext);
    const open: ViewKeyOutboundChannel = {
      status,
      receiver,
      channel,
      outgoingIndex,
      nextMessage,
      openedAt,
    };
    return Result.ok([open, rest] as const);
  });

const readNote = (start: Cursor, at: number): Read<ViewKeyNote> =>
  Result.gen(function* () {
    const [commitment, afterCommitment] = yield* readDigest(start, `notes[${at}].commitment`);
    const [nullifier, rest] = yield* readDigest(afterCommitment, `notes[${at}].nullifier`);
    const note: ViewKeyNote = { commitment: `0x${commitment}`, nullifier: `0x${nullifier}` };
    return Result.ok([note, rest] as const);
  });

const readViewKey = (bytes: Uint8Array): Result<ViewKey, InvalidViewKeyError> =>
  Result.gen(function* () {
    const [chainId, afterChainId] = yield* readChainId({ bytes, offset: 0 });
    const [pool, afterPool] = yield* readAddress(afterChainId);
    const [owner, afterOwner] = yield* readDigest(afterPool, "owner");
    const [selfChannel, afterSelf] = yield* readChannel(afterOwner);
    const [selfNext, afterNext] = yield* readCounter(afterSelf, "channels.self.nextMessage");
    const [inbound, afterInbound] = yield* readList(afterNext, readInbound);
    const [outbound, afterOutbound] = yield* readList(afterInbound, readOutbound);
    const [notes, end] = yield* readList(afterOutbound, readNote);
    if (end.offset !== bytes.length) {
      return Result.err(lengthError());
    }
    return Result.ok({
      chainId,
      pool,
      owner,
      selfChannel: selfChannel.slice(2),
      channels: { self: { nextMessage: selfNext }, inbound, outbound },
      notes,
    });
  });

export const decodeViewKey = (text: string): Result<ViewKey, InvalidViewKeyError> =>
  bodyOf(text).andThen(base64Bytes).andThen(readViewKey);
