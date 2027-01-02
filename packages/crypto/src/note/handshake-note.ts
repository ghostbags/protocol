import { chacha20poly1305 } from "@noble/ciphers/chacha.js";
import { shake256 } from "@noble/hashes/sha3.js";
import { noteCommitment } from "@orbinum/crypto";
import { Result } from "better-result";
import { bytesToHex, hexToBytes } from "viem";
import { CryptoNotLoadedError } from "../bag/open-bag.ts";
import { toChannelNote } from "./channel-note.ts";
import type { ChannelNote, OpenedChannelNote } from "./channel-note.ts";
import { isHandshakeMemo } from "./payment-memo.ts";

const MESSAGE_KEY_LABEL = "orbinum/v1/message-key";
const KEY_BYTES = 32;
const AEAD_NONCE = new Uint8Array(12);
const HANDSHAKE_HEADER_END = 1137;
const HANDSHAKE_NOTE_START = 1233;
const VALUE_BYTES = 16;
const ASSET_BYTES = 4;
const NOTE_PLAINTEXT_BYTES = 68;
const CHANNEL_PATTERN = /^[0-9a-f]{64}$/;

export type OpenHandshakeNoteParameters = {
  readonly owner: string;
  readonly channel: string;
  readonly memo: Uint8Array;
  readonly commitment: string;
};

const messageKeyZero = (channel: string): Uint8Array => {
  const label = new TextEncoder().encode(MESSAGE_KEY_LABEL);
  return shake256(Uint8Array.of(label.length, ...label, ...hexToBytes(`0x${channel}`)), {
    dkLen: KEY_BYTES,
  });
};

const littleEndian = (bytes: Uint8Array): bigint =>
  bytes.toReversed().reduce((total, byte) => total * 256n + BigInt(byte), 0n);

const noteOfPlaintext = (plaintext: Uint8Array): ChannelNote | undefined =>
  plaintext.length === NOTE_PLAINTEXT_BYTES
    ? toChannelNote({
        value: littleEndian(plaintext.slice(0, VALUE_BYTES)).toString(),
        asset: Number(littleEndian(plaintext.slice(VALUE_BYTES, VALUE_BYTES + ASSET_BYTES))),
        blinding: bytesToHex(plaintext.slice(VALUE_BYTES + ASSET_BYTES)).slice(2),
      })
    : undefined;

const decryptNote = (channel: string, memo: Uint8Array): ChannelNote | undefined =>
  Result.try(() =>
    chacha20poly1305(
      messageKeyZero(channel),
      AEAD_NONCE,
      memo.slice(0, HANDSHAKE_HEADER_END),
    ).decrypt(memo.slice(HANDSHAKE_NOTE_START)),
  )
    .map(noteOfPlaintext)
    .unwrapOr(undefined);

const notLoaded = (cause: unknown): CryptoNotLoadedError =>
  new CryptoNotLoadedError({
    message:
      "The @orbinum/crypto WASM module is not loaded, so the note commitment of the handshake cannot be checked. Load the module first, then scan again.",
    cause,
  });

const checkCommitment = (
  note: ChannelNote,
  parameters: OpenHandshakeNoteParameters,
): Result<OpenedChannelNote, CryptoNotLoadedError> =>
  Result.try({
    try: () => noteCommitment(note.value.toString(), note.asset, parameters.owner, note.blinding),
    catch: notLoaded,
  }).map((commitment): OpenedChannelNote =>
    commitment === parameters.commitment
      ? { status: "opened", note }
      : { status: "wrong-commitment", note },
  );

export const openHandshakeNote = (
  parameters: OpenHandshakeNoteParameters,
): Result<OpenedChannelNote, CryptoNotLoadedError> => {
  const note =
    isHandshakeMemo(parameters.memo) && CHANNEL_PATTERN.test(parameters.channel)
      ? decryptNote(parameters.channel, parameters.memo)
      : undefined;
  return note === undefined
    ? Result.ok({ status: "not-opened" })
    : checkCommitment(note, parameters);
};
