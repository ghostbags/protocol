import { parseGhostAddress, sealChannelNote } from "@ghostbags/crypto";
import type {
  Bag,
  ChannelNote,
  CryptoNotLoadedError,
  InvalidGhostAddressError,
} from "@ghostbags/crypto";
import { Result } from "better-result";
import type { BagChannels, BagState } from "../bag/bag-state.ts";
import type { GhostClientData } from "../client/create-ghost-client.ts";
import { UnsupportedReceiverError } from "../errors/unsupported-receiver-error.ts";

export type PaymentMemoRequest = {
  readonly bag: Bag;
  readonly state: BagState;
  readonly to: string;
  readonly note: ChannelNote;
  readonly selfMessageNumber: number;
};

export type PaymentMemo = {
  readonly owner: string;
  readonly memo: Uint8Array;
  readonly channels: BagChannels;
};

export type PlanPaymentMemo<E> = (
  client: GhostClientData,
  request: PaymentMemoRequest,
) => Promise<Result<PaymentMemo, E>>;

export type SelfPaymentMemoError =
  | CryptoNotLoadedError
  | InvalidGhostAddressError
  | UnsupportedReceiverError;

const unsupported = (to: string): UnsupportedReceiverError =>
  new UnsupportedReceiverError({
    to,
    message: `This SDK version sends only to the same Bag, and ${to} is another Bag. Update the SDK to send to other Bags.`,
  });

const selfMemo = (request: PaymentMemoRequest): Result<PaymentMemo, CryptoNotLoadedError> =>
  sealChannelNote({
    channel: request.bag.selfChannel,
    messageNumber: request.selfMessageNumber,
    note: request.note,
  }).map((memo) => ({ owner: request.bag.owner, memo, channels: request.state.channels }));

export const selfPaymentMemo: PlanPaymentMemo<SelfPaymentMemoError> = (_client, request) =>
  Promise.resolve(
    parseGhostAddress(request.to).andThen((to) =>
      to === request.bag.ghostAddress ? selfMemo(request) : Result.err(unsupported(request.to)),
    ),
  );
