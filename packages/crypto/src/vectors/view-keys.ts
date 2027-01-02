import { noteCommitment } from "@orbinum/crypto";
import { base64urlnopad } from "@scure/base";
import type { Result } from "better-result";
import { panic } from "better-result";
import { bytesToHex } from "viem";
import { openBag } from "../bag/open-bag.ts";
import type { Bag } from "../bag/open-bag.ts";
import { noteNullifier } from "../note/channel-note.ts";
import { sealHandshakeMemo } from "../note/payment-memo.ts";
import { decodeViewKey, encodeViewKey, VIEW_KEY_PREFIX } from "../view-key/view-key.ts";
import type {
  InvalidViewKeyReason,
  ViewKey,
  ViewKeyChannels,
  ViewKeyNote,
} from "../view-key/view-key.ts";
import { isHex, parseVectorFile, VECTOR_FILE_FORMAT, VECTOR_FILE_VERSION } from "./file.ts";
import type { Hex, VectorFile, VectorFileError } from "./file.ts";

export const VIEW_KEYS_SUITE = "view-keys";

export type ValidViewKeyVector = {
  readonly name: string;
  readonly valid: true;
  readonly bagSeed: Hex;
  readonly viewKey: ViewKey;
  readonly text: string;
};

export type InvalidViewKeyVector = {
  readonly name: string;
  readonly valid: false;
  readonly text: string;
  readonly reason: InvalidViewKeyReason;
};

export type ViewKeyVector = ValidViewKeyVector | InvalidViewKeyVector;

export type ViewKeyCase =
  | {
      readonly name: string;
      readonly valid: true;
      readonly bagSeed: Uint8Array;
      readonly viewKey: (bag: Bag) => ViewKey;
    }
  | {
      readonly name: string;
      readonly valid: false;
      readonly text: () => string;
      readonly reason: InvalidViewKeyReason;
    };

const isReason = (value: unknown): value is InvalidViewKeyReason =>
  value === "format" || value === "version" || value === "length" || value === "field";

const decodesTo = (text: string, viewKey: unknown): boolean =>
  decodeViewKey(text).match({
    ok: (decoded) => JSON.stringify(decoded) === JSON.stringify(viewKey),
    err: () => false,
  });

const isValidVector = (item: object): item is ValidViewKeyVector =>
  "valid" in item &&
  item.valid === true &&
  "bagSeed" in item &&
  isHex(item.bagSeed) &&
  "text" in item &&
  typeof item.text === "string" &&
  "viewKey" in item &&
  decodesTo(item.text, item.viewKey);

const isInvalidVector = (item: object): item is InvalidViewKeyVector =>
  "valid" in item &&
  item.valid === false &&
  "text" in item &&
  typeof item.text === "string" &&
  "reason" in item &&
  isReason(item.reason);

export const isViewKeyVector = (item: unknown): item is ViewKeyVector =>
  typeof item === "object" &&
  item !== null &&
  "name" in item &&
  typeof item.name === "string" &&
  (isValidVector(item) || isInvalidVector(item));

const bagOf = (fill: number): Bag =>
  openBag(new Uint8Array(32).fill(fill)).match({
    ok: (bag) => bag,
    err: (error) => panic(`A View key test Bag cannot be opened: ${error.message}`),
  });

const channelTo = (sender: Bag, outgoingIndex: number, receiver: Bag): Hex =>
  sealHandshakeMemo({
    bag: sender,
    outgoingIndex,
    receiver,
    note: { value: 1n, asset: 1, blinding: "01000000".repeat(12) },
  }).match({
    ok: (sealed): Hex => `0x${sealed.channel}`,
    err: (error) => panic(`A View key test channel cannot be made: ${error.message}`),
  });

const noteOf = (bag: Bag, value: bigint, asset: number, blinding: string): ViewKeyNote => {
  const commitment = noteCommitment(value.toString(), asset, bag.owner, blinding);
  return noteNullifier(commitment, bag.spendingKey).match({
    ok: (nullifier): ViewKeyNote => ({
      commitment: `0x${commitment}`,
      nullifier: `0x${nullifier}`,
    }),
    err: (error) => panic(`A View key test nullifier cannot be made: ${error.message}`),
  });
};

const TESTNET_POOL: Hex = "0xe87221708b5e35155f189e7939305b63cec8c9c3";
const OTHER_POOL: Hex = "0x00000000000000000000000000000000000000b0";

const NEW_CHANNELS: ViewKeyChannels = { self: { nextMessage: 1 }, inbound: [], outbound: [] };

const channelsAfterPayments = (bag: Bag): ViewKeyChannels => ({
  self: { nextMessage: 4 },
  inbound: [{ channel: channelTo(bagOf(0x7f), 0, bag), nextMessage: 2, openedAt: 3 }],
  outbound: [
    {
      status: "open",
      receiver: bagOf(0x7f).owner,
      channel: channelTo(bag, 0, bagOf(0x7f)),
      outgoingIndex: 0,
      nextMessage: 3,
      openedAt: 1,
    },
    {
      status: "pending",
      receiver: bagOf(0x42).owner,
      channel: channelTo(bag, 1, bagOf(0x42)),
      outgoingIndex: 1,
    },
  ],
});

const afterPayments = (bag: Bag): ViewKey => ({
  chainId: 1952,
  pool: TESTNET_POOL,
  owner: bag.owner,
  selfChannel: bag.selfChannel,
  channels: channelsAfterPayments(bag),
  notes: [
    noteOf(bag, 99_850n, 1, "07000000".repeat(12)),
    noteOf(bag, 68_000n, 1, "0d000000".repeat(12)),
    noteOf(bag, 10_000n, 1, "03000000".repeat(12)),
  ],
});

const SEED_03 = new Uint8Array(32).fill(0x03);

const paymentsText = (): string =>
  encodeViewKey(afterPayments(bagOf(0x03))).match({
    ok: (text) => text,
    err: (error) => panic(`The View key test case cannot be encoded: ${error.message}`),
  });

const paymentsBytes = (): Uint8Array =>
  base64urlnopad.decode(paymentsText().slice(VIEW_KEY_PREFIX.length));

const textOf = (bytes: Uint8Array): string => `${VIEW_KEY_PREFIX}${base64urlnopad.encode(bytes)}`;

const OWNER_AT = 8 + 20;
const SELF_COUNTER_AT = OWNER_AT + 48 + 32;
const FIRST_OUTBOUND_STATUS_AT = SELF_COUNTER_AT + 4 + 4 + (32 + 4 + 4) + 4;

const withBytes = (at: number, bytes: ReadonlyArray<number>): string => {
  const copy = Uint8Array.from(paymentsBytes());
  copy.set(bytes, at);
  return textOf(copy);
};

export const VIEW_KEY_CASES: ReadonlyArray<ViewKeyCase> = [
  {
    name: "a new Bag with seed 0x03 on testnet, with no payment channels and no notes",
    valid: true,
    bagSeed: SEED_03,
    viewKey: (bag) => ({
      chainId: 1952,
      pool: TESTNET_POOL,
      owner: bag.owner,
      selfChannel: bag.selfChannel,
      channels: NEW_CHANNELS,
      notes: [],
    }),
  },
  {
    name: "Bag seed 0x03 after payments: self channel at message 4, one inbound channel from Bag seed 0x7f, an open outbound channel to Bag seed 0x7f, a pending outbound channel to Bag seed 0x42, and 3 notes",
    valid: true,
    bagSeed: SEED_03,
    viewKey: afterPayments,
  },
  {
    name: "Bag seed 0x7f on chain 196 with one note and no payment channels",
    valid: true,
    bagSeed: new Uint8Array(32).fill(0x7f),
    viewKey: (bag) => ({
      chainId: 196,
      pool: OTHER_POOL,
      owner: bag.owner,
      selfChannel: bag.selfChannel,
      channels: { ...NEW_CHANNELS, self: { nextMessage: 2 } },
      notes: [noteOf(bag, 100_000n, 1, "09000000".repeat(12))],
    }),
  },
  {
    name: "a string with the prefix gbvk1. instead of gbview1.",
    valid: false,
    text: () => `gbvk1.${paymentsText().slice(VIEW_KEY_PREFIX.length)}`,
    reason: "format",
  },
  {
    name: "a View key with a + character, which is not URL-safe base64",
    valid: false,
    text: () => `${paymentsText().slice(0, -2)}+A`,
    reason: "format",
  },
  {
    name: "a View key with padding at the end",
    valid: false,
    text: () => `${paymentsText()}=`,
    reason: "format",
  },
  {
    name: "a View key of version 2",
    valid: false,
    text: () => `gbview2.${paymentsText().slice(VIEW_KEY_PREFIX.length)}`,
    reason: "version",
  },
  {
    name: "a View key with its last byte cut off",
    valid: false,
    text: () => textOf(paymentsBytes().slice(0, -1)),
    reason: "length",
  },
  {
    name: "a View key with one more byte after its last note",
    valid: false,
    text: () => textOf(Uint8Array.of(...paymentsBytes(), 0)),
    reason: "length",
  },
  {
    name: "a View key whose owner is not a canonical digest (first word 0xffffffff)",
    valid: false,
    text: () => withBytes(OWNER_AT, [0xff, 0xff, 0xff, 0xff]),
    reason: "field",
  },
  {
    name: "a View key whose self channel counter is 0",
    valid: false,
    text: () => withBytes(SELF_COUNTER_AT, [0, 0, 0, 0]),
    reason: "field",
  },
  {
    name: "a View key with outbound channel status 2",
    valid: false,
    text: () => withBytes(FIRST_OUTBOUND_STATUS_AT, [2]),
    reason: "field",
  },
];

const viewKeyVector = (testCase: ViewKeyCase): ViewKeyVector => {
  if (!testCase.valid) {
    return { name: testCase.name, valid: false, text: testCase.text(), reason: testCase.reason };
  }
  const viewKey = testCase.viewKey(
    openBag(testCase.bagSeed).match({
      ok: (bag) => bag,
      err: (error) => panic(`The "${testCase.name}" Bag cannot be opened: ${error.message}`),
    }),
  );
  return encodeViewKey(viewKey).match({
    ok: (text): ViewKeyVector => ({
      name: testCase.name,
      valid: true,
      bagSeed: bytesToHex(testCase.bagSeed),
      viewKey,
      text,
    }),
    err: (error) => panic(`The "${testCase.name}" View key cannot be encoded: ${error.message}`),
  });
};

export const viewKeyVectorFile = (
  cases: ReadonlyArray<ViewKeyCase>,
): VectorFile<ViewKeyVector> => ({
  format: VECTOR_FILE_FORMAT,
  version: VECTOR_FILE_VERSION,
  suite: VIEW_KEYS_SUITE,
  description:
    'View keys of Bags. A View key is the text "gbview1." and then the bytes below in URL-safe base64 with no padding. Bytes, big-endian: chainId (8), pool (20), owner (48, a digest), self channel key (32), self channel next message (4), inbound count (4) and for each inbound channel: channel key (32), next message (4), openedAt leaf index (4); outbound count (4) and for each outbound channel: status (1: 0 = pending, 1 = open), receiver owner (48), channel key (32), outgoing index (4) and, if open, next message (4) and openedAt leaf index (4); note count (4) and for each note: commitment (48) and nullifier (48), with nullifier = nullifier(commitment, spendingKey) of @orbinum/crypto 0.3.1. Message counters are at least 1. owner = owner(spendingKey(bagSeed, 0)) and the self channel key = selfChannel(bagSeed, 0). A reader refuses a wrong prefix or base64 ("format"), another version ("version"), too few or too many bytes ("length"), and a non-canonical digest, a counter of 0 or an unknown status ("field").',
  vectors: cases.map(viewKeyVector),
});

export const parseViewKeyVectors = (
  json: string,
): Result<ReadonlyArray<ViewKeyVector>, VectorFileError> =>
  parseVectorFile(json, VIEW_KEYS_SUITE, isViewKeyVector).map((file) => file.vectors);
