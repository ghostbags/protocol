import { parseGhostAddress } from "@ghostbags/crypto";
import type { Bag, ChannelNote, MemoReceiver } from "@ghostbags/crypto";
import { Result } from "better-result";
import type { GetBundleErrorType } from "../actions/get-bundle.ts";
import { getBundleResult } from "../actions/get-bundle.ts";
import type { BagState } from "../bag/bag-state.ts";
import type { ChainContract } from "../chains/types.ts";
import type { GhostClientData } from "../client/create-ghost-client.ts";
import type { ChainError } from "../errors/to-chain-error.ts";
import { planPaymentMemos } from "../memos/plan-payment-memos.ts";
import type { PaymentMemoPlan, PlanPaymentMemosError } from "../memos/plan-payment-memos.ts";
import { queuedSelfTags, shieldMemoCursor } from "../memos/queued-self-tags.ts";
import type { QueuedSelfTagsError } from "../memos/queued-self-tags.ts";

export type SendMemoRequest = {
  readonly bag: Bag;
  readonly state: BagState;
  readonly to: string;
  readonly payment: ChannelNote;
  readonly change: ChannelNote;
};

export type PlanSendMemos<E> = (
  client: GhostClientData,
  pool: ChainContract,
  request: SendMemoRequest,
) => Promise<Result<PaymentMemoPlan, E>>;

export type BagSendMemosError =
  | ChainError
  | GetBundleErrorType
  | PlanPaymentMemosError
  | QueuedSelfTagsError;

const receiverOf = async (
  client: GhostClientData,
  bag: Bag,
  to: string,
): Promise<Result<MemoReceiver, GetBundleErrorType>> =>
  Result.gen(async function* () {
    const ghostAddress = yield* parseGhostAddress(to);
    if (ghostAddress === bag.ghostAddress) {
      return Result.ok({ ghostAddress, keyBundle: bag.keyBundle });
    }
    const bundle = yield* Result.await(getBundleResult(client, { ghostAddress }));
    return Result.ok({ ghostAddress, keyBundle: bundle.keyBundle });
  });

export const bagSendMemos: PlanSendMemos<BagSendMemosError> = async (client, pool, request) =>
  Result.gen(async function* () {
    const receiver = yield* Result.await(receiverOf(client, request.bag, request.to));
    const queued = yield* Result.await(queuedSelfTags(client, request.state));
    const plan = yield* planPaymentMemos({
      bag: request.bag,
      state: request.state,
      receiver,
      payment: request.payment,
      change: request.change,
      queuedSelfTags: queued.tags,
    });
    const shieldMemos = yield* shieldMemoCursor(request.bag, plan.state.channels.self, queued);
    return Result.ok({ ...plan, state: { ...plan.state, shieldMemos } });
  });
