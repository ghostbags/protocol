import { Result } from "better-result";
import type { Address } from "../chains/types.ts";
import type { GhostClientData } from "../client/create-ghost-client.ts";
import { toPublicClient } from "../client/viem-clients.ts";
import { walletAccount } from "../client/wallet-account.ts";
import { ghostPoolAbi } from "../contracts/ghost-pool-abi.ts";
import { ghostPoolAddress } from "../contracts/ghost-pool-address.ts";
import { toRefundError } from "../contracts/refund-error.ts";
import { revertReason } from "../contracts/revert-reason.ts";
import type { ContractNotDeployedError } from "../errors/contract-not-deployed-error.ts";
import type { NoWalletAccountError } from "../errors/no-wallet-account-error.ts";
import type { RefundNotAvailableError } from "../errors/refund-not-available-error.ts";
import type { RefundRejectedError } from "../errors/refund-rejected-error.ts";
import { ShieldNotFoundError } from "../errors/shield-not-found-error.ts";
import { toChainError } from "../errors/to-chain-error.ts";
import type { ChainError } from "../errors/to-chain-error.ts";
import { throwOnError } from "../shell/throw-on-error.ts";

export type PrepareRefundParameters = {
  readonly shieldId: bigint;
  readonly account?: Address;
};

export type RefundPlan = {
  readonly pool: Address;
  readonly shieldId: bigint;
  readonly account: Address;
  readonly token: Address;
  readonly amount: bigint;
};

export type PrepareRefundReturnType = RefundPlan;

export type PrepareRefundErrorType =
  | ChainError
  | ContractNotDeployedError
  | NoWalletAccountError
  | RefundNotAvailableError
  | RefundRejectedError
  | ShieldNotFoundError;

type QueuedShield = { readonly token: Address; readonly amount: bigint };

const notFound = (shieldId: bigint): ShieldNotFoundError =>
  new ShieldNotFoundError({
    shieldId,
    message: `The pool has no shield ${shieldId}. Use the shield id of the ShieldQueued event of your shield.`,
  });

const checkShieldId = (shieldId: bigint): Result<bigint, ShieldNotFoundError> =>
  shieldId < 1n ? Result.err(notFound(shieldId)) : Result.ok(shieldId);

const readShield = (
  client: GhostClientData,
  pool: Address,
  shieldId: bigint,
): Promise<Result<QueuedShield, ChainError | ShieldNotFoundError>> =>
  Result.tryPromise({
    try: async (): Promise<QueuedShield> => {
      const shield = await toPublicClient(client).readContract({
        address: pool,
        abi: ghostPoolAbi,
        functionName: "getShield",
        args: [shieldId],
      });
      return { token: shield.token, amount: shield.amount };
    },
    catch: (cause) =>
      revertReason(cause) === "UnknownShield" ? notFound(shieldId) : toChainError(cause),
  });

const simulateRefund = (
  client: GhostClientData,
  pool: Address,
  shieldId: bigint,
  account: Address,
): Promise<Result<void, RefundNotAvailableError | RefundRejectedError | ChainError>> =>
  Result.tryPromise({
    try: async () => {
      await toPublicClient(client).simulateContract({
        account,
        address: pool,
        abi: ghostPoolAbi,
        functionName: "refund",
        args: [shieldId],
      });
    },
    catch: toRefundError(shieldId),
  });

const prepare = async (
  client: GhostClientData,
  parameters: PrepareRefundParameters,
): Promise<Result<RefundPlan, PrepareRefundErrorType>> =>
  Result.gen(async function* () {
    const shieldId = yield* checkShieldId(parameters.shieldId);
    const pool = yield* ghostPoolAddress(client);
    const account = yield* Result.await(walletAccount(client, parameters.account));
    const shield = yield* Result.await(readShield(client, pool, shieldId));
    yield* Result.await(simulateRefund(client, pool, shieldId, account));
    return Result.ok({ pool, shieldId, account, token: shield.token, amount: shield.amount });
  });

export const prepareRefund: (
  client: GhostClientData,
  parameters: PrepareRefundParameters,
) => Promise<PrepareRefundReturnType> = throwOnError(prepare);
