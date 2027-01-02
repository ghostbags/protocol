import { randomBlinding, sealChannelNote } from "@ghostbags/crypto";
import type { Bag, ChannelNote, CryptoNotLoadedError, NewNote } from "@ghostbags/crypto";
import { Result } from "better-result";
import { bytesToHex } from "viem";
import type { Hex } from "viem";
import type { BagNote, BagState } from "../bag/bag-state.ts";
import { checkBagState } from "../bag/check-bag-state.ts";
import type { Address } from "../chains/types.ts";
import type { GhostClientData } from "../client/create-ghost-client.ts";
import { ghostPoolContract } from "../contracts/ghost-pool-address.ts";
import type { BagStateMismatchError } from "../errors/bag-state-mismatch-error.ts";
import type { ContractNotDeployedError } from "../errors/contract-not-deployed-error.ts";
import { InsufficientBalanceError } from "../errors/insufficient-balance-error.ts";
import { InvalidSendAmountError } from "../errors/invalid-send-amount-error.ts";
import { MergeNeededError } from "../errors/merge-needed-error.ts";
import type { ServiceNotConfiguredError } from "../errors/service-not-configured-error.ts";
import type { ChainError } from "../errors/to-chain-error.ts";
import type { VerifierUnavailableError } from "../errors/verifier-unavailable-error.ts";
import { selfPaymentMemo } from "../send/payment-memo.ts";
import type { PlanPaymentMemo, SelfPaymentMemoError } from "../send/payment-memo.ts";
import { selectNotes } from "../send/select-notes.ts";
import { freeSelfMessages } from "../send/self-messages.ts";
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
};

export type SendPlan = {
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
  readonly root: Hex;
  readonly inputs: ReadonlyArray<SendInput>;
  readonly outputs: readonly [NewNote, NewNote];
  readonly memos: readonly [Hex, Hex];
  readonly state: BagState;
};

export type PrepareSendReturnType = SendPlan;

type PrepareSendBaseError =
  | BagStateMismatchError
  | ChainError
  | ContractNotDeployedError
  | CryptoNotLoadedError
  | InsufficientBalanceError
  | InvalidSendAmountError
  | MergeNeededError
  | ServiceNotConfiguredError
  | SpendPathsError
  | VerifierUnavailableError;

export type PrepareSendErrorType = PrepareSendBaseError | SelfPaymentMemoError;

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

const chooseNotes = (
  state: BagState,
  token: Address,
  amount: bigint,
  fee: bigint,
): Result<ReadonlyArray<BagNote>, InsufficientBalanceError | MergeNeededError> => {
  const required = amount + fee;
  const selection = selectNotes(
    state.notes.filter((note) => sameToken(note.token, token)),
    amount,
    fee,
  );
  switch (selection.status) {
    case "selected":
      return Result.ok(selection.notes);
    case "insufficient":
      return Result.err(
        new InsufficientBalanceError({
          token,
          required,
          available: selection.available,
          message: `The send needs ${required} base units with the Network fee of ${fee}, but the Bag has ${selection.available}.`,
        }),
      );
    case "merge-needed":
      return Result.err(
        new MergeNeededError({
          token,
          required,
          available: selection.available,
          largestSend: selection.largestSend,
          message: `The Bag has ${selection.available} base units, but no 2 notes hold the ${required} that the send needs. Merge notes first, or send at most ${selection.largestSend}.`,
        }),
      );
    default: {
      const unknown: never = selection;
      return unknown;
    }
  }
};

const channelNote = (client: GhostClientData, asset: number, value: bigint): ChannelNote => ({
  value,
  asset,
  blinding: randomBlinding(client.randomBytes),
});

export const prepareSendWith =
  <E>(planPaymentMemo: PlanPaymentMemo<E>) =>
  async (
    client: GhostClientData,
    parameters: PrepareSendParameters,
  ): Promise<Result<SendPlan, PrepareSendBaseError | E>> =>
    Result.gen(async function* () {
      const { bag, token } = parameters;
      const amount = yield* checkAmount(parameters.amount);
      const pool = yield* ghostPoolContract(client);
      const indexer = yield* indexerOf(client);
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
      const notes = yield* chooseNotes(state, token, amount, fee);
      const spend = yield* Result.await(spendPaths(client, indexer, pool.address, notes));
      const messages = yield* Result.await(freeSelfMessages(client, pool, bag, state));
      const inputTotal = notes.reduce((total, note) => total + note.value, 0n);
      const change = inputTotal - amount - fee;
      const paymentNote = channelNote(client, asset, amount);
      const changeNote = channelNote(client, asset, change);
      const payment = yield* Result.await(
        planPaymentMemo(client, {
          bag,
          state,
          to: parameters.to,
          note: paymentNote,
          selfMessageNumber: messages.payment,
        }),
      );
      const changeMemo = yield* sealChannelNote({
        channel: bag.selfChannel,
        messageNumber: messages.change,
        note: changeNote,
      });
      const nextMessage = Math.max(
        state.channels.self.nextMessage,
        messages.change + 1,
        messages.payment + 1,
      );
      const plan: SendPlan = {
        bag,
        chainId: client.chain.id,
        pool: pool.address,
        to: parameters.to,
        token,
        asset,
        amount,
        fees: { network: fee },
        total: amount + fee,
        change,
        root: spend.root,
        inputs: spend.inputs,
        outputs: [
          { value: amount, owner: payment.owner, blinding: paymentNote.blinding },
          { value: change, owner: bag.owner, blinding: changeNote.blinding },
        ],
        memos: [bytesToHex(payment.memo), bytesToHex(changeMemo)],
        state: { ...state, channels: { ...payment.channels, self: { nextMessage } } },
      };
      return Result.ok(plan);
    });

export const prepareSend: (
  client: GhostClientData,
  parameters: PrepareSendParameters,
) => Promise<PrepareSendReturnType> = throwOnError(prepareSendWith(selfPaymentMemo));
