import { randomBlinding, sealShieldNote } from "@ghostbags/crypto";
import type { Bag, CryptoNotLoadedError } from "@ghostbags/crypto";
import { panic, Result } from "better-result";
import type { Hex } from "viem";
import type { BagState } from "../bag/bag-state.ts";
import { checkBagState } from "../bag/check-bag-state.ts";
import type { Address, ChainContract } from "../chains/types.ts";
import type { GhostClientData } from "../client/create-ghost-client.ts";
import { toPublicClient } from "../client/viem-clients.ts";
import { ghostPoolAbi } from "../contracts/ghost-pool-abi.ts";
import { ghostPoolContract } from "../contracts/ghost-pool-address.ts";
import { revertReason } from "../contracts/revert-reason.ts";
import type { BagStateMismatchError } from "../errors/bag-state-mismatch-error.ts";
import type { ContractNotDeployedError } from "../errors/contract-not-deployed-error.ts";
import { InvalidShieldAmountError } from "../errors/invalid-shield-amount-error.ts";
import { ShieldRejectedError } from "../errors/shield-rejected-error.ts";
import { toChainError } from "../errors/to-chain-error.ts";
import type { ChainError } from "../errors/to-chain-error.ts";
import { queuedSelfTags, shieldMemoCursor } from "../memos/queued-self-tags.ts";
import type { QueuedSelfTagsError } from "../memos/queued-self-tags.ts";
import { takeSelfMessage } from "../memos/self-message.ts";
import { throwOnError } from "../shell/throw-on-error.ts";

export type PrepareShieldParameters = {
  readonly bag: Bag;
  readonly state: BagState;
  readonly token: Address;
  readonly amount: bigint;
  readonly account?: Address;
};

export type ShieldPlan = {
  readonly pool: Address;
  readonly account: Address | undefined;
  readonly token: Address;
  readonly amount: bigint;
  readonly asset: number;
  readonly appId: number;
  readonly protocolFeeBps: number;
  readonly appFeeBps: number;
  readonly maxAppFeeBps: number;
  readonly protocolFee: bigint;
  readonly appFee: bigint;
  readonly netAmount: bigint;
  readonly hiddenOwner: Hex;
  readonly memo: Hex;
  readonly state: BagState;
};

export type PrepareShieldReturnType = ShieldPlan;

export type PrepareShieldErrorType =
  | BagStateMismatchError
  | ChainError
  | ContractNotDeployedError
  | CryptoNotLoadedError
  | InvalidShieldAmountError
  | QueuedSelfTagsError
  | ShieldRejectedError;

type ShieldQuote = {
  readonly asset: number;
  readonly protocolFeeBps: number;
  readonly appFeeBps: number;
  readonly protocolFee: bigint;
  readonly appFee: bigint;
  readonly netAmount: bigint;
};

const checkAmount = (amount: bigint): Result<bigint, InvalidShieldAmountError> =>
  amount > 0n
    ? Result.ok(amount)
    : Result.err(
        new InvalidShieldAmountError({
          amount,
          message: `A Shield amount is a positive number of base units, but it is ${amount}.`,
        }),
      );

const toQuoteError = (cause: unknown): ShieldRejectedError | ChainError => {
  const reason = revertReason(cause);
  return reason === undefined
    ? toChainError(cause)
    : new ShieldRejectedError({
        reason,
        message: `GhostPool refuses this Shield (${reason}). No transaction was sent.`,
        cause,
      });
};

const quoteShield = (
  client: GhostClientData,
  pool: ChainContract,
  parameters: PrepareShieldParameters,
  appId: number,
): Promise<Result<ShieldQuote, ShieldRejectedError | ChainError>> =>
  Result.tryPromise({
    try: () =>
      toPublicClient(client).readContract({
        address: pool.address,
        abi: ghostPoolAbi,
        functionName: "quoteShield",
        args: [parameters.token, parameters.amount, BigInt(appId)],
      }),
    catch: toQuoteError,
  });

const prepare = async (
  client: GhostClientData,
  parameters: PrepareShieldParameters,
): Promise<Result<ShieldPlan, PrepareShieldErrorType>> =>
  Result.gen(async function* () {
    const amount = yield* checkAmount(parameters.amount);
    const pool = yield* ghostPoolContract(client);
    const state = yield* checkBagState(parameters.state, {
      chainId: client.chain.id,
      pool: pool.address,
      owner: parameters.bag.owner,
      action: "shield",
      hint: "Pass the state that scanBag gave for this Bag on this Pool.",
    });
    const appId = client.appId ?? 0;
    const quote = yield* Result.await(quoteShield(client, pool, parameters, appId));
    const queued = yield* Result.await(queuedSelfTags(client, state));
    const { messageNumber, self } = yield* takeSelfMessage(
      parameters.bag,
      state.channels.self,
      queued.tags,
    );
    const shieldMemos = yield* shieldMemoCursor(parameters.bag, self, queued);
    const shielded = yield* sealShieldNote({
      bag: parameters.bag,
      asset: quote.asset,
      value: quote.netAmount,
      messageNumber,
      blinding: randomBlinding(client.randomBytes),
    }).mapError((error) =>
      error._tag === "InvalidShieldNoteError"
        ? panic(`GhostPool quoted a Shield that makes no note: ${error.message}`)
        : error,
    );
    return Result.ok({
      pool: pool.address,
      account: parameters.account,
      token: parameters.token,
      amount,
      asset: quote.asset,
      appId,
      protocolFeeBps: quote.protocolFeeBps,
      appFeeBps: quote.appFeeBps,
      maxAppFeeBps: quote.appFeeBps,
      protocolFee: quote.protocolFee,
      appFee: quote.appFee,
      netAmount: quote.netAmount,
      hiddenOwner: shielded.hiddenOwner,
      memo: shielded.memo,
      state: { ...state, channels: { ...state.channels, self }, shieldMemos },
    });
  });

export const prepareShield: (
  client: GhostClientData,
  parameters: PrepareShieldParameters,
) => Promise<PrepareShieldReturnType> = throwOnError(prepare);
