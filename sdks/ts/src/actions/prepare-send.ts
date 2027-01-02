import { randomBlinding } from "@ghostbags/crypto";
import type { Bag, ChannelNote, CryptoNotLoadedError, NewNote } from "@ghostbags/crypto";
import { Result } from "better-result";
import { bytesToHex } from "viem";
import type { Hex } from "viem";
import type { BagNote, BagState } from "../bag/bag-state.ts";
import { checkBagState } from "../bag/check-bag-state.ts";
import { planMerges } from "../bag/plan-merges.ts";
import type { Merge, MergeInput, MergePlan } from "../bag/plan-merges.ts";
import { checkSpendingKey } from "../bag/check-spending-key.ts";
import type { Address } from "../chains/types.ts";
import type { GhostClientData } from "../client/create-ghost-client.ts";
import { ghostPoolContract } from "../contracts/ghost-pool-address.ts";
import type { BagStateMismatchError } from "../errors/bag-state-mismatch-error.ts";
import type { ContractNotDeployedError } from "../errors/contract-not-deployed-error.ts";
import { InsufficientBalanceError } from "../errors/insufficient-balance-error.ts";
import { InvalidSendAmountError } from "../errors/invalid-send-amount-error.ts";
import type { NoSpendingKeyError } from "../errors/no-spending-key-error.ts";
import type { ServiceNotConfiguredError } from "../errors/service-not-configured-error.ts";
import type { ChainError } from "../errors/to-chain-error.ts";
import type { VerifierUnavailableError } from "../errors/verifier-unavailable-error.ts";
import { bagSendMemos } from "../send/payment-memo.ts";
import type { PaymentMemoPlan } from "../memos/plan-payment-memos.ts";
import type { BagSendMemosError, PlanSendMemos } from "../send/payment-memo.ts";
import { spendPaths } from "../send/spend-paths.ts";
import type { SendInput, SpendPathsError } from "../send/spend-paths.ts";
import { indexerOf } from "../services/indexer-of.ts";
import { networkFee } from "../services/network-fee.ts";
import { verifiersOf } from "../services/verifiers-of.ts";
import { throwOnError } from "../shell/throw-on-error.ts";

export type { SendInput } from "../send/spend-paths.ts";

export type PrepareSendParameters = {
  readonly bag: Bag;
  readonly state: BagState;
  readonly to: string;
  readonly token: Address;
  readonly amount: bigint;
};

export type SendFees = {
  readonly network: bigint;
  readonly merges: bigint;
};

type SendPlanBase = {
  readonly bag: Bag;
  readonly chainId: number;
  readonly pool: Address;
  readonly to: string;
  readonly token: Address;
  readonly asset: number;
  readonly amount: bigint;
  readonly fees: SendFees;
  readonly total: bigint;
  readonly change: bigint;
  readonly merges: ReadonlyArray<Merge>;
  readonly outputs: readonly [NewNote, NewNote];
  readonly memos: readonly [Hex, Hex];
  readonly state: BagState;
};

export type ReadySendPlan = SendPlanBase & {
  readonly status: "ready";
  readonly root: Hex;
  readonly inputs: ReadonlyArray<SendInput>;
};

export type MergeFirstSendPlan = SendPlanBase & {
  readonly status: "merge-first";
  readonly spends: ReadonlyArray<MergeInput>;
};

export type SendPlan = ReadySendPlan | MergeFirstSendPlan;

export type PrepareSendReturnType = SendPlan;

type PrepareSendBaseError =
  | BagStateMismatchError
  | ChainError
  | ContractNotDeployedError
  | CryptoNotLoadedError
  | InsufficientBalanceError
  | InvalidSendAmountError
  | NoSpendingKeyError
  | ServiceNotConfiguredError
  | SpendPathsError
  | VerifierUnavailableError;

export type PrepareSendErrorType = PrepareSendBaseError | BagSendMemosError;

const checkAmount = (amount: bigint): Result<bigint, InvalidSendAmountError> =>
  amount > 0n
    ? Result.ok(amount)
    : Result.err(
        new InvalidSendAmountError({
          amount,
          message: `A send amount is a positive number of base units, but it is ${amount}.`,
        }),
      );

const sameToken = (a: Address, b: Address): boolean => a.toLowerCase() === b.toLowerCase();

const assetOf = (
  state: BagState,
  token: Address,
  required: bigint,
): Result<number, InsufficientBalanceError> => {
  const known = state.tokens.find((entry) => sameToken(entry.token, token));
  return known === undefined
    ? Result.err(
        new InsufficientBalanceError({
          token,
          required,
          available: 0n,
          message: `The Bag has no notes of the token ${token}.`,
        }),
      )
    : Result.ok(known.asset);
};

type PlannedMerges = Extract<MergePlan, { status: "planned" }>;

const planSpends = (
  state: BagState,
  token: Address,
  amount: bigint,
  fee: bigint,
): Result<PlannedMerges, InsufficientBalanceError> => {
  const plan = planMerges(
    state.notes.filter((note) => sameToken(note.token, token)),
    { amount, fee, action: "send" },
  );
  return plan.status === "planned"
    ? Result.ok(plan)
    : Result.err(
        new InsufficientBalanceError({
          token,
          required: plan.required,
          available: plan.available,
          message: `The send needs ${plan.required} base units with its Network fees, but the Bag can spend ${plan.available}.`,
        }),
      );
};

const channelNote = (client: GhostClientData, asset: number, value: bigint): ChannelNote => ({
  value,
  asset,
  blinding: randomBlinding(client.randomBytes),
});

const notesOf = (inputs: ReadonlyArray<MergeInput>): ReadonlyArray<BagNote> =>
  inputs.flatMap((input) => (input.source === "note" ? [input.note] : []));

const mergeFeesOf = (merges: ReadonlyArray<Merge>): bigint =>
  merges.reduce((total, merge) => total + merge.fee, 0n);

type PlanCosts = {
  readonly fee: bigint;
  readonly mergeFees: bigint;
  readonly change: bigint;
  readonly merges: ReadonlyArray<Merge>;
};

type PlannedSend = Pick<SendPlanBase, "bag" | "to" | "token" | "asset" | "amount">;

const planBase = (
  client: GhostClientData,
  pool: Address,
  send: PlannedSend,
  costs: PlanCosts,
  memos: PaymentMemoPlan,
): SendPlanBase => ({
  bag: send.bag,
  chainId: client.chain.id,
  pool,
  to: send.to,
  token: send.token,
  asset: send.asset,
  amount: send.amount,
  fees: { network: costs.fee, merges: costs.mergeFees },
  total: send.amount + costs.fee + costs.mergeFees,
  change: costs.change,
  merges: costs.merges,
  outputs: memos.outputs,
  memos: [bytesToHex(memos.memos[0]), bytesToHex(memos.memos[1])],
  state: memos.state,
});

export type FixedSend = {
  readonly bag: Bag;
  readonly state: BagState;
  readonly to: string;
  readonly token: Address;
  readonly asset: number;
  readonly amount: bigint;
  readonly fee: bigint;
  readonly notes: ReadonlyArray<BagNote>;
};

export const prepareFixedSend = async <E>(
  client: GhostClientData,
  planSendMemos: PlanSendMemos<E>,
  send: FixedSend,
): Promise<Result<ReadySendPlan, PrepareSendBaseError | E>> =>
  Result.gen(async function* () {
    const pool = yield* ghostPoolContract(client);
    const indexer = yield* indexerOf(client);
    const spend = yield* Result.await(spendPaths(client, indexer, pool.address, send.notes));
    const inputTotal = send.notes.reduce((total, note) => total + note.value, 0n);
    const change = inputTotal - send.amount - send.fee;
    const memos = yield* Result.await(
      planSendMemos(client, pool, {
        bag: send.bag,
        state: send.state,
        to: send.to,
        payment: channelNote(client, send.asset, send.amount),
        change: channelNote(client, send.asset, change),
      }),
    );
    const plan: ReadySendPlan = {
      ...planBase(
        client,
        pool.address,
        send,
        { fee: send.fee, mergeFees: 0n, change, merges: [] },
        memos,
      ),
      status: "ready",
      root: spend.root,
      inputs: spend.inputs,
    };
    return Result.ok(plan);
  });

export type CompleteSendError =
  | ContractNotDeployedError
  | ServiceNotConfiguredError
  | SpendPathsError;

export const completeSend = async (
  client: GhostClientData,
  plan: MergeFirstSendPlan,
  notes: ReadonlyArray<BagNote>,
): Promise<Result<ReadySendPlan, CompleteSendError>> =>
  Result.gen(async function* () {
    const indexer = yield* indexerOf(client);
    const spend = yield* Result.await(spendPaths(client, indexer, plan.pool, notes));
    const { spends: _spends, ...base } = plan;
    const ready: ReadySendPlan = {
      ...base,
      status: "ready",
      root: spend.root,
      inputs: spend.inputs,
    };
    return Result.ok(ready);
  });

export const prepareSendWith =
  <E>(planSendMemos: PlanSendMemos<E>) =>
  async (
    client: GhostClientData,
    parameters: PrepareSendParameters,
  ): Promise<Result<SendPlan, PrepareSendBaseError | E>> =>
    Result.gen(async function* () {
      const { token } = parameters;
      const bag = yield* checkSpendingKey(parameters.bag, "send");
      const amount = yield* checkAmount(parameters.amount);
      const pool = yield* ghostPoolContract(client);
      yield* indexerOf(client);
      const verifiers = yield* verifiersOf(client);
      const state = yield* checkBagState(parameters.state, {
        chainId: client.chain.id,
        pool: pool.address,
        owner: bag.owner,
        action: "send",
        hint: "Pass the state that scanBag gave for this Bag on this Pool.",
      });
      const fee = yield* Result.await(networkFee(verifiers));
      const asset = yield* assetOf(state, token, amount + fee);
      const spends = yield* planSpends(state, token, amount, fee);
      const send = { bag, state, to: parameters.to, token, asset, amount, fee };
      if (spends.merges.length === 0) {
        const ready = yield* Result.await(
          prepareFixedSend(client, planSendMemos, { ...send, notes: notesOf(spends.inputs) }),
        );
        return Result.ok(ready);
      }
      const change = spends.value - amount - fee;
      const memos = yield* Result.await(
        planSendMemos(client, pool, {
          bag,
          state,
          to: parameters.to,
          payment: channelNote(client, asset, amount),
          change: channelNote(client, asset, change),
        }),
      );
      const plan: MergeFirstSendPlan = {
        ...planBase(
          client,
          pool.address,
          { bag, to: parameters.to, token, asset, amount },
          {
            fee,
            mergeFees: mergeFeesOf(spends.merges),
            change,
            merges: spends.merges,
          },
          memos,
        ),
        status: "merge-first",
        spends: spends.inputs,
      };
      return Result.ok(plan);
    });

export const prepareSend: (
  client: GhostClientData,
  parameters: PrepareSendParameters,
) => Promise<PrepareSendReturnType> = throwOnError(prepareSendWith(bagSendMemos));
