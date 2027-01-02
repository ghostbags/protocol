import { noteCommitment } from "@orbinum/crypto";
import { panic, Result } from "better-result";
import { bytesToHex, hexToBytes } from "viem";
import { openBag } from "../bag/open-bag.ts";
import { isDigest } from "../field/digest.ts";
import {
  handshakeOutgoingTag,
  sealHandshakeMemo,
  sealTaggedMemo,
  TAGGED_MEMO_FORMAT,
} from "../note/payment-memo.ts";
import { isHex, parseVectorFile, VECTOR_FILE_FORMAT, VECTOR_FILE_VERSION } from "./file.ts";
import type { Hex, VectorFile, VectorFileError } from "./file.ts";

export const PAYMENT_MEMOS_SUITE = "payment-memos";

export type PaymentMemoFormat = "handshake" | "tagged";

export type PaymentMemoVector = {
  readonly name: string;
  readonly senderSeed: Hex;
  readonly receiverSeed: Hex;
  readonly receiverGhostAddress: string;
  readonly receiverOwner: string;
  readonly outgoingIndex: number;
  readonly format: PaymentMemoFormat;
  readonly messageNumber: number;
  readonly channel: string;
  readonly value: string;
  readonly asset: number;
  readonly blinding: string;
  readonly memo: Hex;
  readonly memoTag: Hex;
  readonly commitment: string;
};

export type PaymentMemoCase = {
  readonly name: string;
  readonly senderSeed: Uint8Array;
  readonly receiverSeed: Uint8Array;
  readonly outgoingIndex: number;
  readonly messageNumber: number;
  readonly value: bigint;
  readonly asset: number;
  readonly blinding: string;
};

const isHexOf = (value: unknown, hexLength: number): value is string =>
  typeof value === "string" && new RegExp(`^[0-9a-f]{${hexLength}}$`).test(value);

const isWhole = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

const isFormat = (value: unknown): value is PaymentMemoFormat =>
  value === "handshake" || value === "tagged";

export const isPaymentMemoVector = (item: unknown): item is PaymentMemoVector =>
  typeof item === "object" &&
  item !== null &&
  "name" in item &&
  typeof item.name === "string" &&
  "senderSeed" in item &&
  isHex(item.senderSeed) &&
  "receiverSeed" in item &&
  isHex(item.receiverSeed) &&
  "receiverGhostAddress" in item &&
  typeof item.receiverGhostAddress === "string" &&
  "receiverOwner" in item &&
  isDigest(item.receiverOwner) &&
  "outgoingIndex" in item &&
  isWhole(item.outgoingIndex) &&
  "format" in item &&
  isFormat(item.format) &&
  "messageNumber" in item &&
  isWhole(item.messageNumber) &&
  "channel" in item &&
  isHexOf(item.channel, 64) &&
  "value" in item &&
  typeof item.value === "string" &&
  /^(0|[1-9][0-9]*)$/.test(item.value) &&
  "asset" in item &&
  isWhole(item.asset) &&
  "blinding" in item &&
  isDigest(item.blinding) &&
  "memo" in item &&
  isHex(item.memo) &&
  "memoTag" in item &&
  isHex(item.memoTag) &&
  "commitment" in item &&
  isDigest(item.commitment);

const tagOf = (memo: Hex): Hex => {
  const bytes = hexToBytes(memo);
  return bytes[0] === TAGGED_MEMO_FORMAT
    ? bytesToHex(bytes.slice(1, 17))
    : (handshakeOutgoingTag(bytes) ?? panic("A payment memo vector has no tag."));
};

const formatOf = (messageNumber: number): PaymentMemoFormat =>
  messageNumber === 0 ? "handshake" : "tagged";

export const paymentMemoVector = (testCase: PaymentMemoCase): PaymentMemoVector =>
  Result.gen(function* () {
    const sender = yield* openBag(testCase.senderSeed);
    const receiver = yield* openBag(testCase.receiverSeed);
    const note = { value: testCase.value, asset: testCase.asset, blinding: testCase.blinding };
    const handshake = yield* sealHandshakeMemo({
      bag: sender,
      outgoingIndex: testCase.outgoingIndex,
      receiver,
      note,
    });
    const memo =
      testCase.messageNumber === 0
        ? handshake.memo
        : yield* sealTaggedMemo({
            channel: handshake.channel,
            messageNumber: testCase.messageNumber,
            note,
          });
    return Result.ok({
      name: testCase.name,
      senderSeed: bytesToHex(testCase.senderSeed),
      receiverSeed: bytesToHex(testCase.receiverSeed),
      receiverGhostAddress: receiver.ghostAddress,
      receiverOwner: receiver.owner,
      outgoingIndex: testCase.outgoingIndex,
      format: formatOf(testCase.messageNumber),
      messageNumber: testCase.messageNumber,
      channel: handshake.channel,
      value: testCase.value.toString(),
      asset: testCase.asset,
      blinding: testCase.blinding,
      memo,
      memoTag: tagOf(memo),
      commitment: noteCommitment(
        testCase.value.toString(),
        testCase.asset,
        receiver.owner,
        testCase.blinding,
      ),
    });
  }).match({
    ok: (vector) => vector,
    err: (error) => panic(`The "${testCase.name}" test vector case is invalid: ${error.message}`),
  });

const SENDER_SEED = new Uint8Array(32).fill(0x03);
const RECEIVER_SEED = new Uint8Array(32).fill(0x7f);

export const PAYMENT_MEMO_CASES: ReadonlyArray<PaymentMemoCase> = [
  {
    name: "bag seed 0x03 pays 0.05 of asset 1 to bag seed 0x7f for the first time with a handshake, outgoing index 0",
    senderSeed: SENDER_SEED,
    receiverSeed: RECEIVER_SEED,
    outgoingIndex: 0,
    messageNumber: 0,
    value: 50_000n,
    asset: 1,
    blinding: "01000000".repeat(12),
  },
  {
    name: "bag seed 0x03 pays 0.02 of asset 1 to bag seed 0x7f again with message 1 of the same channel",
    senderSeed: SENDER_SEED,
    receiverSeed: RECEIVER_SEED,
    outgoingIndex: 0,
    messageNumber: 1,
    value: 20_000n,
    asset: 1,
    blinding: "02000000".repeat(12),
  },
  {
    name: "bag seed 0x03 pays 7 of asset 2 to bag seed 0x7f with message 2 of the same channel",
    senderSeed: SENDER_SEED,
    receiverSeed: RECEIVER_SEED,
    outgoingIndex: 0,
    messageNumber: 2,
    value: 7_000_000n,
    asset: 2,
    blinding: "00000000ffffff7e".repeat(6),
  },
  {
    name: "bag seed 0x7f pays 0.01 of asset 1 to bag seed 0x03 for the first time with a handshake, outgoing index 0",
    senderSeed: RECEIVER_SEED,
    receiverSeed: SENDER_SEED,
    outgoingIndex: 0,
    messageNumber: 0,
    value: 10_000n,
    asset: 1,
    blinding: "03000000".repeat(12),
  },
];

export const paymentMemoVectorFile = (
  cases: ReadonlyArray<PaymentMemoCase>,
): VectorFile<PaymentMemoVector> => ({
  format: VECTOR_FILE_FORMAT,
  version: VECTOR_FILE_VERSION,
  suite: PAYMENT_MEMOS_SUITE,
  description:
    "Payment memos from @orbinum/crypto 0.3.1. The first payment from a sender Bag to a receiver Bag is a 1317-byte handshake memo (format byte 0x12) sealed with sealHandshake(senderSeed, 0, outgoingIndex, orbpq1 form of receiverGhostAddress, receiver key bundle, note); it opens the 32-byte `channel` and is its message 0. Later payments are 101-byte tagged memos (format byte 0x11) sealed with sealTagged(channel, messageNumber, note), from message 1. `memoTag` is the 16-byte tag of a tagged memo (bytes 1 to 16), or the outgoing tag of a handshake (bytes 1121 to 1136), which is outgoingTag(senderSeed, 0, outgoingIndex). `commitment` is noteCommitment(value, asset, receiverOwner, blinding), the leaf that the memo must match.",
  vectors: cases.map(paymentMemoVector),
});

export const parsePaymentMemoVectors = (
  json: string,
): Result<ReadonlyArray<PaymentMemoVector>, VectorFileError> =>
  parseVectorFile(json, PAYMENT_MEMOS_SUITE, isPaymentMemoVector).map((file) => file.vectors);
