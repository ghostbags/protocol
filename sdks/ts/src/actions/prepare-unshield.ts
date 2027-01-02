import {
  InvalidUnshieldError,
  NoteTooSmallError,
  randomBlinding,
  sealShieldNote,
} from "@ghostbags/crypto";
import type { Bag, CryptoNotLoadedError, MerklePath } from "@ghostbags/crypto";
import { panic, Result } from "better-result";
import { getAddress, isAddress } from "viem";
import type { Hex } from "viem";
import type { BagNote, BagState, SelfChannelState, ShieldMemoCursor } from "../bag/bag-state.ts";
import { checkBagState } from "../bag/check-bag-state.ts";
import { planMerges } from "../bag/plan-merges.ts";
import type { Merge, MergeInput } from "../bag/plan-merges.ts";
import { checkSpendingKey } from "../bag/check-spending-key.ts";
import type { Address } from "../chains/types.ts";
import type { NoSpendingKeyError } from "../errors/no-spending-key-error.ts";
import type { GhostClientData } from "../client/create-ghost-client.ts";
import { ghostPoolContract } from "../contracts/ghost-pool-address.ts";
import type { BagStateMismatchError } from "../errors/bag-state-mismatch-error.ts";
import type { ContractNotDeployedError } from "../errors/contract-not-deployed-error.ts";
import { InsufficientBalanceError } from "../errors/insufficient-balance-error.ts";
import { InvalidAppFeeError } from "../errors/invalid-app-fee-error.ts";
import type { ServiceNotConfiguredError } from "../errors/service-not-configured-error.ts";
import type { ChainError } from "../errors/to-chain-error.ts";
import type { VerifierUnavailableError } from "../errors/verifier-unavailable-error.ts";
import { queuedSelfTags, shieldMemoCursor } from "../memos/queued-self-tags.ts";
import type { QueuedSelfTagsError } from "../memos/queued-self-tags.ts";
import { takeSelfMessage } from "../memos/self-message.ts";
import { notePath } from "../pool/note-path.ts";
import type { NotePathError } from "../pool/note-path.ts";
import { quoteUnshield } from "../pool/unshield-quote.ts";
import type { UnshieldQuote } from "../pool/unshield-quote.ts";
import { indexerOf } from "../services/indexer-of.ts";
import { networkFee as readNetworkFee } from "../services/network-fee.ts";
import { verifiersOf } from "../services/verifiers-of.ts";
import { throwOnError } from "../shell/throw-on-error.ts";

export type PrepareUnshieldParameters = {
  readonly bag: Bag;
  readonly state: BagState;
  readonly token: Address;
  readonly amount: bigint;
  readonly recipient: Address;
  readonly note?: BagNote;
  readonly maxAppFeeBps?: number;
};

export type UnshieldChange = {
  readonly value: bigint;
  readonly blinding: string;
  readonly messageNumber: number;
  readonly commitment: string;
  readonly memo: Hex;
};

type UnshieldPlanBase = {
  readonly bag: Bag;
  readonly chainId: number;
  readonly pool: Address;
  readonly token: Address;
  readonly asset: number;
  readonly appId: number;
  readonly recipient: Address;
  readonly amount: bigint;
  readonly networkFee: bigint;
  readonly protocolFeeBps: number;
  readonly appFeeBps: number;
  readonly maxAppFeeBps: number;
  readonly protocolFee: bigint;
  readonly appFee: bigint;
  readonly netAmount: bigint;
  readonly mergeFees: bigint;
  readonly total: bigint;
  readonly merges: ReadonlyArray<Merge>;
  readonly change: UnshieldChange | undefined;
  readonly state: BagState;
};

export type ReadyUnshieldPlan = UnshieldPlanBase & {
  readonly status: "ready";
  readonly note: BagNote;
  readonly root: Hex;
  readonly path: MerklePath;
};

export type MergeFirstUnshieldPlan = UnshieldPlanBase & {
  readonly status: "merge-first";
};

export type UnshieldPlan = ReadyUnshieldPlan | MergeFirstUnshieldPlan;

export type PrepareUnshieldReturnType = UnshieldPlan;

export type PrepareUnshieldErrorType =
  | BagStateMismatchError
  | ChainError
  | ContractNotDeployedError
  | CryptoNotLoadedError
  | InsufficientBalanceError
  | InvalidAppFeeError
  | InvalidUnshieldError
  | NoSpendingKeyError
  | NotePathError
  | NoteTooSmallError
  | QueuedSelfTagsError
  | ServiceNotConfiguredError
  | VerifierUnavailableError;

const invalid = (field: string, expected: string): InvalidUnshieldError =>
  new InvalidUnshieldError({
    field,
    message: `The "${field}" of the unshield must be ${expected}.`,
  });

const checkAmount = (amount: bigint): Result<bigint, InvalidUnshieldError> =>
  amount > 0n
    ? Result.ok(amount)
    : Result.err(invalid("amount", "a positive number of base units"));

const checkRecipient = (recipient: string): Result<Address, InvalidUnshieldError> =>
  isAddress(recipient, { strict: false })
    ? Result.ok(getAddress(recipient))
    : Result.err(invalid("recipient", "a 20-byte EVM address"));

const sameAddress = (left: Address, right: Address): boolean =>
  left.toLowerCase() === right.toLowerCase();

const unspentOf = (state: BagState, token: Address): ReadonlyArray<BagNote> =>
  state.notes.filter((note) => !note.spent && sameAddress(note.token, token));

const tooSmall = (noteValue: bigint, amount: bigint, fee: bigint): NoteTooSmallError =>
  new NoteTooSmallError({
    noteValue,
    amount,
    fee,
    message: `The note holds ${noteValue}, but the amount and the Network fee are ${amount + fee}. Unshield less, or leave out the note so that the SDK plans merges.`,
  });

type Spends = {
  readonly merges: ReadonlyArray<Merge>;
  readonly note: BagNote | undefined;
  readonly asset: number;
  readonly value: bigint;
};

const firstNote = (inputs: ReadonlyArray<MergeInput>): BagNote =>
  inputs.flatMap((input) => (input.source === "note" ? [input.note] : [])).at(0) ??
  panic("A merge plan spends at least 1 note.");

const givenNote = (
  parameters: PrepareUnshieldParameters,
  given: BagNote,
  fee: bigint,
): Result<Spends, NoteTooSmallError | InvalidUnshieldError> => {
  if (given.spent || !sameAddress(given.token, parameters.token)) {
    return Result.err(invalid("note", "an unspent note of the token in the Bag state"));
  }
  return given.value >= parameters.amount + fee
    ? Result.ok({ merges: [], note: given, asset: given.asset, value: given.value })
    : Result.err(tooSmall(given.value, parameters.amount, fee));
};

const spendsOf = (
  parameters: PrepareUnshieldParameters,
  fee: bigint,
): Result<Spends, InsufficientBalanceError | InvalidUnshieldError | NoteTooSmallError> => {
  if (parameters.note !== undefined) {
    return givenNote(parameters, parameters.note, fee);
  }
  const plan = planMerges(unspentOf(parameters.state, parameters.token), {
    amount: parameters.amount,
    fee,
    action: "unshield",
  });
  if (plan.status === "insufficient") {
    return Result.err(
      new InsufficientBalanceError({
        token: parameters.token,
        required: plan.required,
        available: plan.available,
        message: `The unshield needs ${plan.required} base units with its Network fees, but the Bag can spend ${plan.available}.`,
      }),
    );
  }
  const [input] = plan.inputs;
  return Result.ok({
    merges: plan.merges,
    note: input?.source === "note" ? input.note : undefined,
    asset: firstNote([...plan.inputs, ...plan.merges.flatMap((merge) => merge.inputs)]).asset,
    value: plan.value,
  });
};

const checkMaxAppFee = (
  quote: UnshieldQuote,
  maxAppFeeBps: number | undefined,
): Result<number, InvalidAppFeeError> => {
  const max = maxAppFeeBps ?? quote.appFeeBps;
  return Number.isInteger(max) && max >= quote.appFeeBps && max < 2 ** 16
    ? Result.ok(max)
    : Result.err(
        new InvalidAppFeeError({
          feeBps: quote.appFeeBps,
          maxFeeBps: max,
          message: `The App fee is ${quote.appFeeBps} basis points now, which is above the max App fee of ${max}. Accept a higher max App fee or use another App.`,
        }),
      );
};

type Change = {
  readonly change: UnshieldChange | undefined;
  readonly self: SelfChannelState;
  readonly shieldMemos: ShieldMemoCursor | undefined;
};

const changeOf = (
  client: GhostClientData,
  parameters: PrepareUnshieldParameters,
  asset: number,
  value: bigint,
): Promise<Result<Change, CryptoNotLoadedError | QueuedSelfTagsError>> =>
  Result.gen(async function* () {
    const { self } = parameters.state.channels;
    if (value === 0n) {
      return Result.ok({ change: undefined, self, shieldMemos: parameters.state.shieldMemos });
    }
    const queued = yield* Result.await(queuedSelfTags(client, parameters.state));
    const taken = yield* takeSelfMessage(parameters.bag, self, queued.tags);
    const shieldMemos = yield* shieldMemoCursor(parameters.bag, taken.self, queued);
    const blinding = randomBlinding(client.randomBytes);
    const sealed = yield* sealShieldNote({
      bag: parameters.bag,
      asset,
      value,
      messageNumber: taken.messageNumber,
      blinding,
    }).mapError((error) =>
      error._tag === "InvalidShieldNoteError"
        ? panic(`The change note of an unshield cannot be sealed: ${error.message}`)
        : error,
    );
    return Result.ok({
      change: {
        value,
        blinding,
        messageNumber: taken.messageNumber,
        commitment: sealed.commitment,
        memo: sealed.memo,
      },
      self: taken.self,
      shieldMemos,
    });
  });

export const completeUnshield = async (
  client: GhostClientData,
  plan: MergeFirstUnshieldPlan,
  note: BagNote,
): Promise<Result<ReadyUnshieldPlan, NotePathError | ServiceNotConfiguredError>> =>
  Result.gen(async function* () {
    const indexer = yield* indexerOf(client);
    const { root, path } = yield* Result.await(notePath(client, indexer, plan.pool, note));
    const ready: ReadyUnshieldPlan = { ...plan, status: "ready", note, root, path };
    return Result.ok(ready);
  });

const prepare = async (
  client: GhostClientData,
  parameters: PrepareUnshieldParameters,
): Promise<Result<UnshieldPlan, PrepareUnshieldErrorType>> =>
  Result.gen(async function* () {
    yield* checkSpendingKey(parameters.bag, "unshield");
    const amount = yield* checkAmount(parameters.amount);
    const recipient = yield* checkRecipient(parameters.recipient);
    const pool = yield* ghostPoolContract(client);
    const state = yield* checkBagState(parameters.state, {
      chainId: client.chain.id,
      pool: pool.address,
      owner: parameters.bag.owner,
      action: "unshield",
      hint: "Pass the state that scanBag gave for this Bag on this Pool.",
    });
    const indexer = yield* indexerOf(client);
    const verifiers = yield* verifiersOf(client);
    const networkFee = yield* Result.await(readNetworkFee(verifiers));
    const spends = yield* spendsOf(parameters, networkFee);
    const appId = client.appId ?? 0;
    const quote = yield* Result.await(
      quoteUnshield(client, pool.address, { token: parameters.token, amount, appId }),
    );
    const maxAppFeeBps = yield* checkMaxAppFee(quote, parameters.maxAppFeeBps);
    const { asset } = spends;
    const { change, self, shieldMemos } = yield* Result.await(
      changeOf(client, parameters, asset, spends.value - amount - networkFee),
    );
    const mergeFees = spends.merges.reduce((total, merge) => total + merge.fee, 0n);
    const base: UnshieldPlanBase = {
      bag: parameters.bag,
      chainId: client.chain.id,
      pool: pool.address,
      token: getAddress(parameters.token),
      asset,
      appId,
      recipient,
      amount,
      networkFee,
      protocolFeeBps: quote.protocolFeeBps,
      appFeeBps: quote.appFeeBps,
      maxAppFeeBps,
      protocolFee: quote.protocolFee,
      appFee: quote.appFee,
      netAmount: quote.netAmount,
      mergeFees,
      total: amount + networkFee + mergeFees,
      merges: spends.merges,
      change,
      state: {
        ...state,
        channels: { ...state.channels, self },
        ...(shieldMemos === undefined ? null : { shieldMemos }),
      },
    };
    if (spends.note === undefined) {
      const plan: MergeFirstUnshieldPlan = { ...base, status: "merge-first" };
      return Result.ok(plan);
    }
    const { root, path } = yield* Result.await(
      notePath(client, indexer, pool.address, spends.note),
    );
    const plan: ReadyUnshieldPlan = { ...base, status: "ready", note: spends.note, root, path };
    return Result.ok(plan);
  });

export const prepareUnshield: (
  client: GhostClientData,
  parameters: PrepareUnshieldParameters,
) => Promise<PrepareUnshieldReturnType> = throwOnError(prepare);
