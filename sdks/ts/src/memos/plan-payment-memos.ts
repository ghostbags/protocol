import {
  checkKeyBundle,
  InvalidMemoNoteError,
  nextMessageNumber,
  sealHandshakeMemo,
  sealTaggedMemo,
} from "@ghostbags/crypto";
import type {
  Bag,
  CheckKeyBundleError,
  CryptoNotLoadedError,
  MemoNote,
  MemoReceiver,
  NewNote,
  PrivateSendMemos,
} from "@ghostbags/crypto";
import { Result } from "better-result";
import { hexToBytes } from "viem";
import type { Hex } from "viem";
import type {
  BagChannels,
  BagState,
  OpenOutboundChannel,
  OutboundChannel,
} from "../bag/bag-state.ts";
import { BagStateMismatchError } from "../errors/bag-state-mismatch-error.ts";

export type PaymentMemoKind = "handshake" | "tagged" | "self";

export type PlanPaymentMemosParameters = {
  readonly bag: Bag;
  readonly state: BagState;
  readonly receiver: MemoReceiver;
  readonly payment: MemoNote;
  readonly change: MemoNote;
  readonly queuedSelfTags: ReadonlyArray<Hex>;
};

export type PaymentMemoPlan = {
  readonly kind: PaymentMemoKind;
  readonly memos: PrivateSendMemos;
  readonly outputs: readonly [NewNote, NewNote];
  readonly state: BagState;
};

export type PlanPaymentMemosError =
  | BagStateMismatchError
  | CheckKeyBundleError
  | CryptoNotLoadedError
  | InvalidMemoNoteError;

type Sealed = {
  readonly memo: Hex;
  readonly channels: BagChannels;
};

type Paid = Sealed & { readonly kind: PaymentMemoKind };

const bare = (hex: Hex): string => hex.slice(2);

const checkOwner = (bag: Bag, state: BagState): Result<BagState, BagStateMismatchError> =>
  state.owner === bag.owner
    ? Result.ok(state)
    : Result.err(
        new BagStateMismatchError({
          field: "owner",
          message:
            "The Bag state is the state of another Bag. Pass the state that scanBag gave for this Bag.",
        }),
      );

const checkAsset = (payment: MemoNote, change: MemoNote): Result<MemoNote, InvalidMemoNoteError> =>
  payment.asset === change.asset
    ? Result.ok(change)
    : Result.err(
        new InvalidMemoNoteError({
          field: "asset",
          message: `The payment and the change of one send have the same asset, but the payment has asset ${payment.asset} and the change has asset ${change.asset}.`,
        }),
      );

const sealInSelfChannel = (
  bag: Bag,
  channels: BagChannels,
  note: MemoNote,
  queuedSelfTags: ReadonlyArray<Hex>,
): Result<Sealed, CryptoNotLoadedError | InvalidMemoNoteError> =>
  Result.gen(function* () {
    const messageNumber = yield* nextMessageNumber(
      bag.selfChannel,
      queuedSelfTags,
      channels.self.nextMessage,
    );
    const memo = yield* sealTaggedMemo({ channel: bag.selfChannel, messageNumber, note });
    return Result.ok({ memo, channels: { ...channels, self: { nextMessage: messageNumber + 1 } } });
  });

const openChannelTo = (channels: BagChannels, receiver: string): OpenOutboundChannel | undefined =>
  channels.outbound.find(
    (channel): channel is OpenOutboundChannel =>
      channel.status === "open" && channel.receiver === receiver,
  );

const payInChannel = (
  channels: BagChannels,
  open: OpenOutboundChannel,
  note: MemoNote,
): Result<Paid, CryptoNotLoadedError | InvalidMemoNoteError> =>
  sealTaggedMemo({ channel: bare(open.channel), messageNumber: open.nextMessage, note }).map(
    (memo) => ({
      kind: "tagged",
      memo,
      channels: {
        ...channels,
        outbound: channels.outbound.map((channel) =>
          channel === open ? { ...open, nextMessage: open.nextMessage + 1 } : channel,
        ),
      },
    }),
  );

const isPendingTo =
  (receiver: string) =>
  (channel: OutboundChannel): boolean =>
    channel.status === "pending" && channel.receiver === receiver;

const payWithHandshake = (
  bag: Bag,
  channels: BagChannels,
  receiver: MemoReceiver,
  receiverOwner: string,
  note: MemoNote,
): Result<Paid, PlanPaymentMemosError> =>
  sealHandshakeMemo({ bag, outgoingIndex: channels.nextOutgoingIndex, receiver, note }).map(
    (sealed) => ({
      kind: "handshake",
      memo: sealed.memo,
      channels: {
        ...channels,
        outbound: [
          ...channels.outbound.filter((channel) => !isPendingTo(receiverOwner)(channel)),
          {
            status: "pending",
            receiver: receiverOwner,
            channel: `0x${sealed.channel}`,
            outgoingIndex: channels.nextOutgoingIndex,
          },
        ],
        nextOutgoingIndex: channels.nextOutgoingIndex + 1,
      },
    }),
  );

const payReceiver = (
  parameters: PlanPaymentMemosParameters,
  receiverOwner: string,
): Result<Paid, PlanPaymentMemosError> => {
  const { bag, state, receiver, payment, queuedSelfTags } = parameters;
  if (receiverOwner === bag.owner) {
    return sealInSelfChannel(bag, state.channels, payment, queuedSelfTags).map((sealed) => ({
      ...sealed,
      kind: "self",
    }));
  }
  const open = openChannelTo(state.channels, receiverOwner);
  return open === undefined
    ? payWithHandshake(bag, state.channels, receiver, receiverOwner, payment)
    : payInChannel(state.channels, open, payment);
};

export const planPaymentMemos = (
  parameters: PlanPaymentMemosParameters,
): Result<PaymentMemoPlan, PlanPaymentMemosError> =>
  Result.gen(function* () {
    const { bag, payment } = parameters;
    const state = yield* checkOwner(bag, parameters.state);
    const change = yield* checkAsset(payment, parameters.change);
    const receiverOwner = (yield* checkKeyBundle(parameters.receiver)).owner;
    const paid = yield* payReceiver(parameters, receiverOwner);
    const changed = yield* sealInSelfChannel(bag, paid.channels, change, parameters.queuedSelfTags);
    return Result.ok<PaymentMemoPlan>({
      kind: paid.kind,
      memos: [hexToBytes(paid.memo), hexToBytes(changed.memo)],
      outputs: [
        { value: payment.value, owner: receiverOwner, blinding: payment.blinding },
        { value: change.value, owner: bag.owner, blinding: change.blinding },
      ],
      state: { ...state, channels: changed.channels },
    });
  });
