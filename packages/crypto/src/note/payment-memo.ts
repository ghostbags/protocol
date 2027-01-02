import {
  memoFormat,
  noteCommitment,
  openHandshake,
  openOutgoing,
  outgoingTag,
  sealHandshake,
  sealTagged,
} from "@orbinum/crypto";
import { Result, TaggedError } from "better-result";
import { bytesToHex } from "viem";
import {
  checkKeyBundle,
  KEY_BUNDLE_LENGTH,
  keyBundleError,
  toOrbinumAddress,
} from "../address/ghost-address.ts";
import type { CheckKeyBundleError, KeyBundle } from "../address/ghost-address.ts";
import { BAG_ACCOUNT, CryptoNotLoadedError } from "../bag/open-bag.ts";
import type { Bag } from "../bag/open-bag.ts";
import { FIELD_MODULUS, isDigest } from "../field/digest.ts";
import { MAX_MESSAGE_NUMBER } from "../shield/shield-note.ts";
import type { Hex } from "../vectors/file.ts";
import { toChannelNote } from "./channel-note.ts";
import type { ChannelNote } from "./channel-note.ts";

export const TAGGED_MEMO_FORMAT = 0x11;
export const TAGGED_MEMO_LENGTH = 101;
export const HANDSHAKE_MEMO_FORMAT = 0x12;
export const HANDSHAKE_MEMO_LENGTH = 1317;
export const HANDSHAKE_OUTGOING_TAG_OFFSET = 1121;
export const MEMO_TAG_LENGTH = 16;
export const FIRST_TAGGED_MESSAGE = 1;

const MAX_NOTE_VALUE = 2n ** 128n - 1n;

export type MemoNote = ChannelNote;

export type MemoNoteField = "messageNumber" | "outgoingIndex" | "value" | "asset" | "blinding";

export class InvalidMemoNoteError extends TaggedError("InvalidMemoNoteError")<{
  field: MemoNoteField;
  message: string;
}> {}

export type MemoReceiver = {
  readonly ghostAddress: string;
  readonly keyBundle: string;
};

export type SealHandshakeMemoParameters = {
  readonly bag: Pick<Bag, "seed">;
  readonly outgoingIndex: number;
  readonly receiver: MemoReceiver;
  readonly note: MemoNote;
};

export type SealedHandshakeMemo = {
  readonly memo: Hex;
  readonly channel: string;
};

export type SealHandshakeMemoError =
  | CheckKeyBundleError
  | CryptoNotLoadedError
  | InvalidMemoNoteError;

export type SealTaggedMemoParameters = {
  readonly channel: string;
  readonly messageNumber: number;
  readonly note: MemoNote;
};

export type SealTaggedMemoError = CryptoNotLoadedError | InvalidMemoNoteError;

export type OpenHandshakeMemoParameters = {
  readonly bag: Pick<Bag, "seed" | "owner">;
  readonly memo: Uint8Array;
  readonly commitment: string;
};

export type OpenedHandshakeMemo =
  | { readonly status: "opened"; readonly channel: string; readonly note: MemoNote }
  | { readonly status: "wrong-commitment"; readonly channel: string; readonly note: MemoNote }
  | { readonly status: "not-opened" };

export type OpenSentHandshakeParameters = {
  readonly bag: Pick<Bag, "seed">;
  readonly outgoingIndex: number;
  readonly memo: Uint8Array;
};

export type SentHandshake = {
  readonly channel: string;
  readonly receiver: string;
  readonly note: MemoNote;
};

const invalid = (field: MemoNoteField, message: string): InvalidMemoNoteError =>
  new InvalidMemoNoteError({ field, message });

const notLoaded = (cause: unknown): CryptoNotLoadedError =>
  new CryptoNotLoadedError({
    message:
      "The @orbinum/crypto WASM module is not loaded, so the payment memo cannot be sealed or opened. Load the module first.",
    cause,
  });

const withLibrary = <T>(compute: () => Awaited<T>): Result<T, CryptoNotLoadedError> =>
  Result.try<T, CryptoNotLoadedError>({ try: compute, catch: notLoaded });

const checkNote = (note: MemoNote): Result<MemoNote, InvalidMemoNoteError> => {
  if (note.value < 0n || note.value > MAX_NOTE_VALUE) {
    return Result.err(
      invalid("value", `A note has a value from 0 to 2^128 - 1, but it is ${note.value}.`),
    );
  }
  if (!Number.isInteger(note.asset) || note.asset < 1 || note.asset >= FIELD_MODULUS) {
    return Result.err(
      invalid(
        "asset",
        `An asset is a whole number from 1 to ${FIELD_MODULUS - 1}, but it is ${note.asset}.`,
      ),
    );
  }
  return isDigest(note.blinding)
    ? Result.ok(note)
    : Result.err(
        invalid(
          "blinding",
          "A blinding is 48 bytes in lowercase hex: 12 little-endian 32-bit words, each smaller than the KoalaBear prime.",
        ),
      );
};

const checkMessageNumber = (messageNumber: number): Result<number, InvalidMemoNoteError> =>
  Number.isInteger(messageNumber) &&
  messageNumber >= FIRST_TAGGED_MESSAGE &&
  messageNumber <= MAX_MESSAGE_NUMBER
    ? Result.ok(messageNumber)
    : Result.err(
        invalid(
          "messageNumber",
          `A tagged memo has a message number from ${FIRST_TAGGED_MESSAGE} to ${MAX_MESSAGE_NUMBER} (message 0 is the handshake), but it is ${messageNumber}.`,
        ),
      );

const checkOutgoingIndex = (outgoingIndex: number): Result<number, InvalidMemoNoteError> =>
  Number.isSafeInteger(outgoingIndex) && outgoingIndex >= 0
    ? Result.ok(outgoingIndex)
    : Result.err(
        invalid(
          "outgoingIndex",
          `An outgoing index is a whole number from 0 to ${Number.MAX_SAFE_INTEGER}, but it is ${outgoingIndex}.`,
        ),
      );

const noteJson = (note: MemoNote): string =>
  JSON.stringify({ value: note.value.toString(), asset: note.asset, blinding: note.blinding });

const isLoaded = (): boolean => Result.try(() => memoFormat(new Uint8Array(0))).isOk();

type HandshakeJson = { readonly memo: string; readonly channel: string };

const toHandshakeJson = (value: unknown): HandshakeJson | undefined =>
  typeof value === "object" &&
  value !== null &&
  "memo" in value &&
  typeof value.memo === "string" &&
  "channel" in value &&
  typeof value.channel === "string"
    ? { memo: value.memo, channel: value.channel }
    : undefined;

const sealWithLibrary = (
  seed: Uint8Array,
  outgoingIndex: number,
  orbinumAddress: string,
  bundle: KeyBundle,
  note: MemoNote,
): Result<SealedHandshakeMemo, SealHandshakeMemoError> =>
  Result.try<HandshakeJson | undefined, SealHandshakeMemoError>({
    try: () =>
      toHandshakeJson(
        JSON.parse(
          sealHandshake(
            seed,
            BAG_ACCOUNT,
            BigInt(outgoingIndex),
            orbinumAddress,
            bundle.bytes.slice(2),
            noteJson(note),
          ),
        ),
      ),
    catch: (cause): SealHandshakeMemoError =>
      isLoaded() ? keyBundleError("xWingKey", KEY_BUNDLE_LENGTH) : notLoaded(cause),
  }).andThen((sealed) =>
    sealed === undefined
      ? Result.err(notLoaded("@orbinum/crypto sealHandshake gave no memo and channel."))
      : Result.ok<SealedHandshakeMemo>({ memo: `0x${sealed.memo}`, channel: sealed.channel }),
  );

export const sealHandshakeMemo = (
  parameters: SealHandshakeMemoParameters,
): Result<SealedHandshakeMemo, SealHandshakeMemoError> =>
  Result.gen(function* () {
    const outgoingIndex = yield* checkOutgoingIndex(parameters.outgoingIndex);
    const note = yield* checkNote(parameters.note);
    const bundle = yield* checkKeyBundle(parameters.receiver);
    const orbinumAddress = yield* toOrbinumAddress(parameters.receiver.ghostAddress);
    return sealWithLibrary(parameters.bag.seed, outgoingIndex, orbinumAddress, bundle, note);
  });

export const sealTaggedMemo = (
  parameters: SealTaggedMemoParameters,
): Result<Hex, SealTaggedMemoError> =>
  Result.gen(function* () {
    const messageNumber = yield* checkMessageNumber(parameters.messageNumber);
    const note = yield* checkNote(parameters.note);
    return withLibrary((): Hex =>
      bytesToHex(sealTagged(parameters.channel, messageNumber, noteJson(note))),
    );
  });

export const isHandshakeMemo = (memo: Uint8Array): boolean =>
  memo.length === HANDSHAKE_MEMO_LENGTH && memo[0] === HANDSHAKE_MEMO_FORMAT;

export const isTaggedMemo = (memo: Uint8Array): boolean =>
  memo.length === TAGGED_MEMO_LENGTH && memo[0] === TAGGED_MEMO_FORMAT;

export const handshakeOutgoingTag = (memo: Uint8Array): Hex | undefined =>
  isHandshakeMemo(memo)
    ? bytesToHex(
        memo.slice(HANDSHAKE_OUTGOING_TAG_OFFSET, HANDSHAKE_OUTGOING_TAG_OFFSET + MEMO_TAG_LENGTH),
      )
    : undefined;

type OpenedJson = { readonly channel: string; readonly note: MemoNote };

const channelOf = (value: unknown): string | undefined =>
  typeof value === "object" &&
  value !== null &&
  "channel" in value &&
  typeof value.channel === "string"
    ? value.channel
    : undefined;

const noteOf = (value: unknown): MemoNote | undefined =>
  typeof value === "object" && value !== null && "note" in value
    ? toChannelNote(value.note)
    : undefined;

const toOpenedJson = (value: unknown): OpenedJson | undefined => {
  const channel = channelOf(value);
  const note = noteOf(value);
  return channel === undefined || note === undefined ? undefined : { channel, note };
};

const parseOpened = (json: string | undefined): OpenedJson | undefined =>
  json === undefined
    ? undefined
    : Result.try(() => toOpenedJson(JSON.parse(json))).unwrapOr(undefined);

const openReceived = (parameters: OpenHandshakeMemoParameters): OpenedHandshakeMemo => {
  const opened = isHandshakeMemo(parameters.memo)
    ? parseOpened(openHandshake(parameters.bag.seed, BAG_ACCOUNT, parameters.memo))
    : undefined;
  if (opened === undefined) {
    return { status: "not-opened" };
  }
  const { note } = opened;
  const commitment = noteCommitment(
    note.value.toString(),
    note.asset,
    parameters.bag.owner,
    note.blinding,
  );
  return commitment === parameters.commitment
    ? { status: "opened", ...opened }
    : { status: "wrong-commitment", ...opened };
};

export const openHandshakeMemo = (
  parameters: OpenHandshakeMemoParameters,
): Result<OpenedHandshakeMemo, CryptoNotLoadedError> => withLibrary(() => openReceived(parameters));

export const outgoingMemoTag = (
  bag: Pick<Bag, "seed">,
  outgoingIndex: number,
): Result<Hex, CryptoNotLoadedError> =>
  withLibrary((): Hex => `0x${outgoingTag(bag.seed, BAG_ACCOUNT, BigInt(outgoingIndex))}`);

const receiverOf = (value: unknown): string | undefined =>
  typeof value === "object" && value !== null && "owner" in value && isDigest(value.owner)
    ? value.owner
    : undefined;

const toSentHandshake = (value: unknown): SentHandshake | undefined => {
  const opened = toOpenedJson(value);
  const receiver = receiverOf(value);
  return opened === undefined || receiver === undefined ? undefined : { ...opened, receiver };
};

const parseSent = (json: string | undefined): SentHandshake | undefined =>
  json === undefined
    ? undefined
    : Result.try(() => toSentHandshake(JSON.parse(json))).unwrapOr(undefined);

export const openSentHandshake = (
  parameters: OpenSentHandshakeParameters,
): Result<SentHandshake | undefined, CryptoNotLoadedError> =>
  withLibrary((): SentHandshake | undefined =>
    isHandshakeMemo(parameters.memo)
      ? parseSent(
          openOutgoing(
            parameters.bag.seed,
            BAG_ACCOUNT,
            BigInt(parameters.outgoingIndex),
            parameters.memo,
          ),
        )
      : undefined,
  );
