import { channelTags, noteCommitment, nullifier, openTagged, sealTagged } from "@orbinum/crypto";
import { panic, Result } from "better-result";
import { CryptoNotLoadedError } from "../bag/open-bag.ts";
import { FIELD_MODULUS, isDigest } from "../field/digest.ts";
import type { Hex } from "../vectors/file.ts";

const MAX_NOTE_VALUE = 2n ** 128n - 1n;
const TAGGED_MEMO_FORMAT = 0x11;
const TAGGED_MEMO_LENGTH = 101;

export type ChannelNote = {
  readonly value: bigint;
  readonly asset: number;
  readonly blinding: string;
};

export type OpenChannelNoteParameters = {
  readonly owner: string;
  readonly channel: string;
  readonly messageNumber: number;
  readonly memo: Uint8Array;
  readonly commitment: string;
};

export type OpenedChannelNote =
  | { readonly status: "opened"; readonly note: ChannelNote }
  | { readonly status: "wrong-commitment"; readonly note: ChannelNote }
  | { readonly status: "not-opened" };

const notLoaded = (cause: unknown): CryptoNotLoadedError =>
  new CryptoNotLoadedError({
    message:
      "The @orbinum/crypto WASM module is not loaded, so the memos cannot be opened. Load the module first, then scan again.",
    cause,
  });

const withLibrary = <T>(compute: () => Awaited<T>): Result<T, CryptoNotLoadedError> =>
  Result.try<T, CryptoNotLoadedError>({ try: compute, catch: notLoaded });

const isNoteValue = (value: unknown): value is string =>
  typeof value === "string" && /^(0|[1-9][0-9]*)$/.test(value) && BigInt(value) <= MAX_NOTE_VALUE;

const isAsset = (asset: unknown): asset is number =>
  typeof asset === "number" && Number.isInteger(asset) && asset >= 1 && asset < FIELD_MODULUS;

export const toChannelNote = (value: unknown): ChannelNote | undefined =>
  typeof value === "object" &&
  value !== null &&
  "value" in value &&
  isNoteValue(value.value) &&
  "asset" in value &&
  isAsset(value.asset) &&
  "blinding" in value &&
  isDigest(value.blinding)
    ? { value: BigInt(value.value), asset: value.asset, blinding: value.blinding }
    : undefined;

const parseNote = (json: string): ChannelNote | undefined =>
  Result.try(() => toChannelNote(JSON.parse(json))).unwrapOr(undefined);

const isTaggedMemo = (memo: Uint8Array): boolean =>
  memo.length === TAGGED_MEMO_LENGTH && memo[0] === TAGGED_MEMO_FORMAT;

const open = (parameters: OpenChannelNoteParameters): OpenedChannelNote => {
  const json = isTaggedMemo(parameters.memo)
    ? openTagged(parameters.channel, parameters.messageNumber, parameters.memo)
    : undefined;
  const note = json === undefined ? undefined : parseNote(json);
  if (note === undefined) {
    return { status: "not-opened" };
  }
  const commitment = noteCommitment(
    note.value.toString(),
    note.asset,
    parameters.owner,
    note.blinding,
  );
  return commitment === parameters.commitment
    ? { status: "opened", note }
    : { status: "wrong-commitment", note };
};

export const openChannelNote = (
  parameters: OpenChannelNoteParameters,
): Result<OpenedChannelNote, CryptoNotLoadedError> => withLibrary(() => open(parameters));

const toTags = (tags: unknown): ReadonlyArray<Hex> =>
  Array.isArray(tags) && tags.every((tag) => typeof tag === "string")
    ? tags.map((tag): Hex => `0x${String(tag)}`)
    : panic("@orbinum/crypto channelTags did not give a JSON array of tags.");

export const channelTagWindow = (
  channel: string,
  from: number,
  count: number,
): Result<ReadonlyArray<Hex>, CryptoNotLoadedError> =>
  withLibrary(() => toTags(JSON.parse(channelTags(channel, from, count))));

export const noteNullifier = (
  commitment: string,
  spendingKey: string,
): Result<string, CryptoNotLoadedError> => withLibrary(() => nullifier(commitment, spendingKey));

export type SealChannelNoteParameters = {
  readonly channel: string;
  readonly messageNumber: number;
  readonly note: ChannelNote;
};

const noteJson = (note: ChannelNote): string =>
  JSON.stringify({ value: note.value.toString(), asset: note.asset, blinding: note.blinding });

export const sealChannelNote = (
  parameters: SealChannelNoteParameters,
): Result<Uint8Array, CryptoNotLoadedError> =>
  withLibrary(() =>
    sealTagged(parameters.channel, parameters.messageNumber, noteJson(parameters.note)),
  );
