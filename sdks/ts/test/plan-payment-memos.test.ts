import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import {
  EMPTY_NOTE_FRONTIER,
  openChannelNote,
  openHandshakeMemo,
  openSentHandshake,
} from "@ghostbags/crypto";
import type { MemoNote } from "@ghostbags/crypto";
import { channelTags, noteCommitment } from "@orbinum/crypto";
import type { Hex } from "viem";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import { planPaymentMemos } from "../src/memos/plan-payment-memos.ts";
import type {
  PaymentMemoPlan,
  PlanPaymentMemosParameters,
} from "../src/memos/plan-payment-memos.ts";
import { loadCrypto, openBag } from "../src/index.ts";
import type { Bag, BagState, OutboundChannel } from "../src/index.ts";

const PAYMENT: MemoNote = { value: 40_000n, asset: 1, blinding: "0a000000".repeat(12) };
const CHANGE: MemoNote = { value: 58_000n, asset: 1, blinding: "0b000000".repeat(12) };

const bag = (fill: number): Bag => openBag(new Uint8Array(32).fill(fill));

const stateOf = (owner: Bag, changes: Partial<BagState["channels"]> = {}): BagState => ({
  chainId: 1952,
  pool: "0x00000000000000000000000000000000000000b0",
  owner: owner.owner,
  tree: EMPTY_NOTE_FRONTIER,
  root: `0x${"00".repeat(48)}`,
  channels: {
    self: { nextMessage: 4 },
    inbound: [],
    outbound: [],
    nextOutgoingIndex: 0,
    ...changes,
  },
  tokens: [],
  notes: [],
});

const receiverOf = (receiver: Bag) => ({
  ghostAddress: receiver.ghostAddress,
  keyBundle: receiver.keyBundle,
});

const plan = (parameters: PlanPaymentMemosParameters): PaymentMemoPlan =>
  planPaymentMemos(parameters).match({
    ok: (planned) => planned,
    err: (error) => expect.fail(error.message),
  });

const commitmentOf = (owner: string, note: MemoNote): string =>
  noteCommitment(note.value.toString(), note.asset, owner, note.blinding);

const tagOf = (channel: string, messageNumber: number): Hex => {
  const [tag]: ReadonlyArray<unknown> = JSON.parse(channelTags(channel, messageNumber, 1));
  return typeof tag === "string" ? `0x${tag}` : expect.fail("no tag");
};

const openIn = (
  owner: Bag,
  channel: string,
  messageNumber: number,
  memo: Uint8Array,
  note: MemoNote,
) =>
  openChannelNote({
    owner: owner.owner,
    channel,
    messageNumber,
    memo,
    commitment: commitmentOf(owner.owner, note),
  }).unwrap();

const openOutbound = (receiver: Bag, channel: Hex, nextMessage: number): OutboundChannel => ({
  status: "open",
  receiver: receiver.owner,
  channel,
  outgoingIndex: 0,
  nextMessage,
  openedAt: 3,
});

beforeAll(async () => {
  const require = createRequire(import.meta.url);
  await loadCrypto({
    wasm: readFileSync(require.resolve("@orbinum/crypto/orbinum_crypto_bg.wasm")),
  });
});

describe("planPaymentMemos", () => {
  it("opens a channel to a new receiver with a handshake and seals the change in the self channel", () => {
    const [sender, receiver] = [bag(0x31), bag(0x32)];
    const state = stateOf(sender);
    const planned = plan({
      bag: sender,
      state,
      receiver: receiverOf(receiver),
      payment: PAYMENT,
      change: CHANGE,
      queuedSelfTags: [],
    });
    const [paymentMemo, changeMemo] = planned.memos;
    const opened = openHandshakeMemo({
      bag: receiver,
      memo: paymentMemo,
      commitment: commitmentOf(receiver.owner, PAYMENT),
    }).unwrap();

    expect(planned.kind).toBe("handshake");
    expect(paymentMemo).toHaveLength(1317);
    expect(opened).toMatchObject({ status: "opened", note: PAYMENT });
    expect(changeMemo).toHaveLength(101);
    expect(openIn(sender, sender.selfChannel, 4, changeMemo, CHANGE)).toStrictEqual({
      status: "opened",
      note: CHANGE,
    });
    expect(planned.outputs).toStrictEqual([
      { value: PAYMENT.value, owner: receiver.owner, blinding: PAYMENT.blinding },
      { value: CHANGE.value, owner: sender.owner, blinding: CHANGE.blinding },
    ]);
    expect(planned.state.channels).toStrictEqual({
      self: { nextMessage: 5 },
      inbound: [],
      outbound: [
        {
          status: "pending",
          receiver: receiver.owner,
          channel: `0x${opened.status === "opened" ? opened.channel : ""}`,
          outgoingIndex: 0,
        },
      ],
      nextOutgoingIndex: 1,
    });
    expect(state.channels.outbound).toStrictEqual([]);
  });

  it("uses the next outgoing index, so the sender finds the handshake again", () => {
    const [sender, receiver] = [bag(0x31), bag(0x32)];
    const planned = plan({
      bag: sender,
      state: stateOf(sender, { nextOutgoingIndex: 6 }),
      receiver: receiverOf(receiver),
      payment: PAYMENT,
      change: CHANGE,
      queuedSelfTags: [],
    });

    expect(
      openSentHandshake({ bag: sender, outgoingIndex: 6, memo: planned.memos[0] }).unwrap(),
    ).toMatchObject({ receiver: receiver.owner, note: PAYMENT });
    expect(planned.state.channels.nextOutgoingIndex).toBe(7);
  });

  it("pays a receiver with an open channel with a tagged memo and the next message number", () => {
    const [sender, receiver] = [bag(0x31), bag(0x32)];
    const channel: Hex = `0x${"5a".repeat(32)}`;
    const planned = plan({
      bag: sender,
      state: stateOf(sender, {
        outbound: [openOutbound(receiver, channel, 3)],
        nextOutgoingIndex: 1,
      }),
      receiver: receiverOf(receiver),
      payment: PAYMENT,
      change: CHANGE,
      queuedSelfTags: [],
    });

    expect(planned.kind).toBe("tagged");
    expect(planned.memos[0]).toHaveLength(101);
    expect(openIn(receiver, channel.slice(2), 3, planned.memos[0], PAYMENT)).toStrictEqual({
      status: "opened",
      note: PAYMENT,
    });
    expect(planned.state.channels.outbound).toStrictEqual([openOutbound(receiver, channel, 4)]);
    expect(planned.state.channels.nextOutgoingIndex).toBe(1);
    expect(planned.state.channels.self).toStrictEqual({ nextMessage: 5 });
  });

  it("sends a new handshake while the first handshake to the receiver is not on the chain yet", () => {
    const [sender, receiver] = [bag(0x31), bag(0x32)];
    const pending: OutboundChannel = {
      status: "pending",
      receiver: receiver.owner,
      channel: `0x${"5b".repeat(32)}`,
      outgoingIndex: 0,
    };
    const planned = plan({
      bag: sender,
      state: stateOf(sender, { outbound: [pending], nextOutgoingIndex: 1 }),
      receiver: receiverOf(receiver),
      payment: PAYMENT,
      change: CHANGE,
      queuedSelfTags: [],
    });

    expect(planned.kind).toBe("handshake");
    expect(planned.state.channels.outbound).toHaveLength(1);
    expect(planned.state.channels.outbound[0]).toMatchObject({
      status: "pending",
      outgoingIndex: 1,
    });
    expect(planned.state.channels.outbound[0]?.channel).not.toBe(pending.channel);
  });

  it("keeps the channels to other receivers", () => {
    const [sender, receiver, other] = [bag(0x31), bag(0x32), bag(0x33)];
    const toOther = openOutbound(other, `0x${"5c".repeat(32)}`, 9);
    const planned = plan({
      bag: sender,
      state: stateOf(sender, { outbound: [toOther], nextOutgoingIndex: 1 }),
      receiver: receiverOf(receiver),
      payment: PAYMENT,
      change: CHANGE,
      queuedSelfTags: [],
    });

    expect(planned.kind).toBe("handshake");
    expect(planned.state.channels.outbound[0]).toStrictEqual(toOther);
    expect(planned.state.channels.outbound).toHaveLength(2);
  });

  it("skips the self-channel numbers of queued shields for the change", () => {
    const [sender, receiver] = [bag(0x31), bag(0x32)];
    const queued = [tagOf(sender.selfChannel, 4), tagOf(sender.selfChannel, 5)];
    const planned = plan({
      bag: sender,
      state: stateOf(sender),
      receiver: receiverOf(receiver),
      payment: PAYMENT,
      change: CHANGE,
      queuedSelfTags: queued,
    });

    expect(openIn(sender, sender.selfChannel, 6, planned.memos[1], CHANGE).status).toBe("opened");
    expect(planned.state.channels.self).toStrictEqual({ nextMessage: 7 });
  });

  it("seals a payment to the Bag itself in its self channel, with no handshake", () => {
    const sender = bag(0x31);
    const planned = plan({
      bag: sender,
      state: stateOf(sender),
      receiver: receiverOf(sender),
      payment: PAYMENT,
      change: CHANGE,
      queuedSelfTags: [],
    });

    expect(planned.kind).toBe("self");
    expect(openIn(sender, sender.selfChannel, 4, planned.memos[0], PAYMENT).status).toBe("opened");
    expect(openIn(sender, sender.selfChannel, 5, planned.memos[1], CHANGE).status).toBe("opened");
    expect(planned.state.channels).toStrictEqual(
      stateOf(sender, { self: { nextMessage: 6 } }).channels,
    );
  });

  it("refuses a key bundle that is not the bundle of the receiver address", () => {
    const [sender, receiver, other] = [bag(0x31), bag(0x32), bag(0x33)];
    const planned = planPaymentMemos({
      bag: sender,
      state: stateOf(sender),
      receiver: { ...receiverOf(receiver), keyBundle: other.keyBundle },
      payment: PAYMENT,
      change: CHANGE,
      queuedSelfTags: [],
    });

    expect(planned.isErr() && planned.error._tag).toBe("KeyBundleMismatchError");
  });

  it("refuses the state of another Bag", () => {
    const [sender, receiver] = [bag(0x31), bag(0x32)];
    const planned = planPaymentMemos({
      bag: sender,
      state: stateOf(receiver),
      receiver: receiverOf(receiver),
      payment: PAYMENT,
      change: CHANGE,
      queuedSelfTags: [],
    });

    expect(planned.isErr() && planned.error).toMatchObject({
      _tag: "BagStateMismatchError",
      field: "owner",
    });
  });

  it("refuses a change note of another asset than the payment", () => {
    const [sender, receiver] = [bag(0x31), bag(0x32)];
    const planned = planPaymentMemos({
      bag: sender,
      state: stateOf(sender),
      receiver: receiverOf(receiver),
      payment: PAYMENT,
      change: { ...CHANGE, asset: 2 },
      queuedSelfTags: [],
    });

    expect(planned.isErr() && planned.error).toMatchObject({
      _tag: "InvalidMemoNoteError",
      field: "asset",
    });
  });
});
