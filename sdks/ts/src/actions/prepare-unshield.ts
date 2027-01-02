import {
  InvalidUnshieldError,
  NoteTooSmallError,
  nextMessageNumber,
  randomBlinding,
  sealShieldNote,
} from "@ghostbags/crypto";
import type { Bag, CryptoNotLoadedError, MerklePath } from "@ghostbags/crypto";
import { panic, Result } from "better-result";
import { getAddress, isAddress } from "viem";
import type { Hex } from "viem";
import type { BagNote, BagState } from "../bag/bag-state.ts";
import type { Address, ChainContract } from "../chains/types.ts";
import type { GhostClientData } from "../client/create-ghost-client.ts";
import { ghostPoolContract } from "../contracts/ghost-pool-address.ts";
import { BagStateMismatchError } from "../errors/bag-state-mismatch-error.ts";
import type { ContractNotDeployedError } from "../errors/contract-not-deployed-error.ts";
import { InvalidAppFeeError } from "../errors/invalid-app-fee-error.ts";
import type { ServiceNotConfiguredError } from "../errors/service-not-configured-error.ts";
import type { ChainError } from "../errors/to-chain-error.ts";
import { DEFAULT_NETWORK_FEE } from "../pool/network-fee.ts";
import { notePath } from "../pool/note-path.ts";
import type { NotePathError } from "../pool/note-path.ts";
import { shieldMemoTags } from "../pool/shield-memo-tags.ts";
import { quoteUnshield } from "../pool/unshield-quote.ts";
import type { UnshieldQuote } from "../pool/unshield-quote.ts";
import { indexerOf } from "../services/indexer-of.ts";
import { throwOnError } from "../shell/throw-on-error.ts";

export type PrepareUnshieldParameters = {
  readonly bag: Bag;
  readonly state: BagState;
  readonly token: Address;
  readonly amount: bigint;
  readonly recipient: Address;
  readonly note?: BagNote;
  readonly maxAppFeeBps?: number;
  readonly networkFee?: bigint;
};

export type UnshieldChange = {
  readonly value: bigint;
  readonly blinding: string;
  readonly messageNumber: number;
  readonly commitment: string;
  readonly memo: Hex;
};

export type UnshieldPlan = {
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
  readonly total: bigint;
  readonly note: BagNote;
  readonly root: Hex;
  readonly path: MerklePath;
  readonly change: UnshieldChange | undefined;
};

export type PrepareUnshieldReturnType = UnshieldPlan;

export type PrepareUnshieldErrorType =
  | BagStateMismatchError
  | ChainError
  | ContractNotDeployedError
  | CryptoNotLoadedError
  | InvalidAppFeeError
  | InvalidUnshieldError
  | NotePathError
  | NoteTooSmallError
  | ServiceNotConfiguredError;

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

const checkState = (
  client: GhostClientData,
  pool: ChainContract,
  parameters: PrepareUnshieldParameters,
): Result<BagState, BagStateMismatchError> => {
  const { state } = parameters;
  if (state.chainId !== client.chain.id) {
    return Result.err(
      new BagStateMismatchError({
        field: "chainId",
        message: `The Bag state is for chain ${state.chainId}, but the client is for chain ${client.chain.id}. Pass the state that scanBag gave on this chain.`,
      }),
    );
  }
  if (state.pool.toLowerCase() !== pool.address.toLowerCase()) {
    return Result.err(
      new BagStateMismatchError({
        field: "pool",
        message: `The Bag state is for Pool ${state.pool}, but the chain has Pool ${pool.address}. Scan the Bag again.`,
      }),
    );
  }
  return state.owner === parameters.bag.owner
    ? Result.ok(state)
    : Result.err(
        new BagStateMismatchError({
          field: "owner",
          message:
            "The Bag state is for another Bag. Pass the state that scanBag gave for this Bag.",
        }),
      );
};

const sameAddress = (left: Address, right: Address): boolean =>
  left.toLowerCase() === right.toLowerCase();

const unspentOf = (state: BagState, token: Address): ReadonlyArray<BagNote> =>
  state.notes.filter((note) => !note.spent && sameAddress(note.token, token));

const tooSmall = (noteValue: bigint, amount: bigint, fee: bigint): NoteTooSmallError =>
  new NoteTooSmallError({
    noteValue,
    amount,
    fee,
    message: `The largest note for this token holds ${noteValue}, but the amount and the Network fee are ${amount + fee}. Merge notes first or unshield less.`,
  });

const pickNote = (
  parameters: PrepareUnshieldParameters,
  fee: bigint,
): Result<BagNote, NoteTooSmallError | InvalidUnshieldError> => {
  const needed = parameters.amount + fee;
  const given = parameters.note;
  if (given !== undefined) {
    if (given.spent || !sameAddress(given.token, parameters.token)) {
      return Result.err(invalid("note", "an unspent note of the token in the Bag state"));
    }
    return given.value >= needed
      ? Result.ok(given)
      : Result.err(tooSmall(given.value, parameters.amount, fee));
  }
  const notes = unspentOf(parameters.state, parameters.token).toSorted((left, right) =>
    left.value < right.value ? -1 : left.value > right.value ? 1 : 0,
  );
  const fitting = notes.find((note) => note.value >= needed);
  return fitting === undefined
    ? Result.err(tooSmall(notes.at(-1)?.value ?? 0n, parameters.amount, fee))
    : Result.ok(fitting);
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

const changeOf = (
  client: GhostClientData,
  pool: ChainContract,
  parameters: PrepareUnshieldParameters,
  asset: number,
  value: bigint,
): Promise<Result<UnshieldChange | undefined, ChainError | CryptoNotLoadedError>> =>
  Result.gen(async function* () {
    if (value === 0n) {
      return Result.ok(undefined);
    }
    const shieldTags = yield* Result.await(shieldMemoTags(client, pool));
    const free = yield* nextMessageNumber(parameters.bag.selfChannel, shieldTags);
    const messageNumber = Math.max(free, parameters.state.channels.self.nextMessage);
    const blinding = randomBlinding(client.randomBytes);
    const sealed = yield* sealShieldNote({
      bag: parameters.bag,
      asset,
      value,
      messageNumber,
      blinding,
    }).mapError((error) =>
      error._tag === "InvalidShieldNoteError"
        ? panic(`The change note of an unshield cannot be sealed: ${error.message}`)
        : error,
    );
    return Result.ok({
      value,
      blinding,
      messageNumber,
      commitment: sealed.commitment,
      memo: sealed.memo,
    });
  });

const prepare = async (
  client: GhostClientData,
  parameters: PrepareUnshieldParameters,
): Promise<Result<UnshieldPlan, PrepareUnshieldErrorType>> =>
  Result.gen(async function* () {
    const amount = yield* checkAmount(parameters.amount);
    const recipient = yield* checkRecipient(parameters.recipient);
    const pool = yield* ghostPoolContract(client);
    yield* checkState(client, pool, parameters);
    const indexer = yield* indexerOf(client);
    const networkFee = parameters.networkFee ?? DEFAULT_NETWORK_FEE;
    const note = yield* pickNote(parameters, networkFee);
    const appId = client.appId ?? 0;
    const quote = yield* Result.await(
      quoteUnshield(client, pool.address, { token: parameters.token, amount, appId }),
    );
    const maxAppFeeBps = yield* checkMaxAppFee(quote, parameters.maxAppFeeBps);
    const { root, path } = yield* Result.await(notePath(client, indexer, pool.address, note));
    const change = yield* Result.await(
      changeOf(client, pool, parameters, note.asset, note.value - amount - networkFee),
    );
    return Result.ok({
      bag: parameters.bag,
      chainId: client.chain.id,
      pool: pool.address,
      token: getAddress(parameters.token),
      asset: note.asset,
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
      total: amount + networkFee,
      note,
      root,
      path,
      change,
    });
  });

export const prepareUnshield: (
  client: GhostClientData,
  parameters: PrepareUnshieldParameters,
) => Promise<PrepareUnshieldReturnType> = throwOnError(prepare);
