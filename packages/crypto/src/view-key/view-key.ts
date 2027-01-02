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

type Reader = {
  readonly take: (length: number) => Result<Uint8Array, InvalidViewKeyError>;
  readonly atEnd: () => boolean;
};

const readerOf = (bytes: Uint8Array): Reader => {
  let offset = 0;
  return {
    take: (length) => {
      if (offset + length > bytes.length) {
        return Result.err(lengthError());
      }
      const part = bytes.slice(offset, offset + length);
      offset += length;
      return Result.ok(part);
    },
    atEnd: () => offset === bytes.length,
  };
};

const readU32 = (reader: Reader) =>
  reader.take(4).map((bytes) => new DataView(bytes.buffer).getUint32(0));

const readCounter = (reader: Reader, field: string) =>
  readU32(reader).andThen((value) =>
    checked(value >= 1, value, field, "a whole number from 1 to 2^32 - 1"),
  );

const readDigest = (reader: Reader, field: string) =>
  reader
    .take(DIGEST_BYTES)
    .andThen((bytes) =>
      checked(
        isDigest(bytesToHex(bytes).slice(2)),
        bytesToHex(bytes).slice(2),
        field,
        "a canonical 48-byte digest",
      ),
    );

const readChannel = (reader: Reader): Result<Hex, InvalidViewKeyError> =>
  reader.take(CHANNEL_KEY_BYTES).map((bytes) => bytesToHex(bytes));

const readChainId = (reader: Reader) =>
  reader
    .take(8)
    .map((bytes) => new DataView(bytes.buffer).getBigUint64(0))
    .andThen((value) =>
      checked(
        value >= 1n && value <= BigInt(Number.MAX_SAFE_INTEGER),
        Number(value),
        "chainId",
        "a chain id from 1 to 2^53 - 1",
      ),
    );

const readList = <T>(
  reader: Reader,
  readItem: (at: number) => Result<T, InvalidViewKeyError>,
): Result<ReadonlyArray<T>, InvalidViewKeyError> =>
  Result.gen(function* () {
    const count = yield* readU32(reader);
    const items: Array<T> = [];
    for (let at = 0; at < count; at += 1) {
      items.push(yield* readItem(at));
    }
    return Result.ok(items);
  });

const readInbound = (reader: Reader, at: number) =>
  Result.gen(function* () {
    const channel = yield* readChannel(reader);
    const nextMessage = yield* readCounter(reader, `channels.inbound[${at}].nextMessage`);
    const openedAt = yield* readU32(reader);
    return Result.ok({ channel, nextMessage, openedAt });
  });

type OutboundStatus = ViewKeyOutboundChannel["status"];

const readStatus = (reader: Reader, at: number): Result<OutboundStatus, InvalidViewKeyError> =>
  reader.take(1).andThen((bytes) => {
    const status = STATUS_BY_BYTE[bytes[0] ?? OPEN_STATUS + 1];
    return status === undefined
      ? Result.err(badField(`channels.outbound[${at}].status`, "0 (pending) or 1 (open)"))
      : Result.ok(status);
  });

const readOutbound = (reader: Reader, at: number) =>
  Result.gen(function* () {
    const status = yield* readStatus(reader, at);
    const receiver = yield* readDigest(reader, `channels.outbound[${at}].receiver`);
    const channel = yield* readChannel(reader);
    const outgoingIndex = yield* readU32(reader);
    if (status === "pending") {
      return Result.ok<ViewKeyOutboundChannel>({ status, receiver, channel, outgoingIndex });
    }
    const nextMessage = yield* readCounter(reader, `channels.outbound[${at}].nextMessage`);
    const openedAt = yield* readU32(reader);
    return Result.ok<ViewKeyOutboundChannel>({
      status,
      receiver,
      channel,
      outgoingIndex,
      nextMessage,
      openedAt,
    });
  });

const readNote = (reader: Reader, at: number) =>
  Result.gen(function* () {
    const commitment = yield* readDigest(reader, `notes[${at}].commitment`);
    const nullifier = yield* readDigest(reader, `notes[${at}].nullifier`);
    return Result.ok<ViewKeyNote>({ commitment: `0x${commitment}`, nullifier: `0x${nullifier}` });
  });

const readViewKey = (bytes: Uint8Array): Result<ViewKey, InvalidViewKeyError> =>
  Result.gen(function* () {
    const reader = readerOf(bytes);
    const chainId = yield* readChainId(reader);
    const pool = bytesToHex(yield* reader.take(ADDRESS_BYTES));
    const owner = yield* readDigest(reader, "owner");
    const selfChannel = (yield* readChannel(reader)).slice(2);
    const selfNext = yield* readCounter(reader, "channels.self.nextMessage");
    const inbound = yield* readList(reader, (at) => readInbound(reader, at));
    const outbound = yield* readList(reader, (at) => readOutbound(reader, at));
    const notes = yield* readList(reader, (at) => readNote(reader, at));
    if (!reader.atEnd()) {
      return Result.err(lengthError());
    }
    return Result.ok({
      chainId,
      pool,
      owner,
      selfChannel,
      channels: { self: { nextMessage: selfNext }, inbound, outbound },
      notes,
    });
  });

export const decodeViewKey = (text: string): Result<ViewKey, InvalidViewKeyError> =>
  bodyOf(text).andThen(base64Bytes).andThen(readViewKey);
