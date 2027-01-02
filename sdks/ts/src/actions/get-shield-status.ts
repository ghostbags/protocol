import { Result } from "better-result";
import type { Address } from "../chains/types.ts";
import type { GhostClientData } from "../client/create-ghost-client.ts";
import { toPublicClient } from "../client/viem-clients.ts";
import { ghostPoolAbi } from "../contracts/ghost-pool-abi.ts";
import { ghostPoolAddress } from "../contracts/ghost-pool-address.ts";
import { revertReason } from "../contracts/revert-reason.ts";
import type { ContractNotDeployedError } from "../errors/contract-not-deployed-error.ts";
import { ShieldNotFoundError } from "../errors/shield-not-found-error.ts";
import { toChainError } from "../errors/to-chain-error.ts";
import type { ChainError } from "../errors/to-chain-error.ts";
import { UnknownShieldStatusError } from "../errors/unknown-shield-status-error.ts";
import { throwOnError } from "../shell/throw-on-error.ts";

export type ShieldStatus = "waiting" | "approved" | "rejected" | "refunded" | "committed";

export type GetShieldStatusParameters = {
  readonly shieldId: bigint;
};

export type GetShieldStatusReturnType = {
  readonly shieldId: bigint;
  readonly status: ShieldStatus;
};

export type GetShieldStatusErrorType =
  | ChainError
  | ContractNotDeployedError
  | ShieldNotFoundError
  | UnknownShieldStatusError;

const STATUS_BY_CODE: ReadonlyArray<ShieldStatus | undefined> = [
  undefined,
  "waiting",
  "approved",
  "rejected",
  "refunded",
  "committed",
];

const notFound = (shieldId: bigint): ShieldNotFoundError =>
  new ShieldNotFoundError({
    shieldId,
    message: `The pool has no shield ${shieldId}. Use the shield id of the ShieldQueued event of your shield.`,
  });

const readStatusCode = (
  client: GhostClientData,
  pool: Address,
  shieldId: bigint,
): Promise<Result<number, ChainError | ShieldNotFoundError>> =>
  Result.tryPromise({
    try: async () =>
      (
        await toPublicClient(client).readContract({
          address: pool,
          abi: ghostPoolAbi,
          functionName: "getShield",
          args: [shieldId],
        })
      ).status,
    catch: (cause) =>
      revertReason(cause) === "UnknownShield" ? notFound(shieldId) : toChainError(cause),
  });

const statusOf = (
  shieldId: bigint,
  code: number,
): Result<GetShieldStatusReturnType, UnknownShieldStatusError> => {
  const status = STATUS_BY_CODE[code];
  return status === undefined
    ? Result.err(
        new UnknownShieldStatusError({
          shieldId,
          code,
          message: `Shield ${shieldId} has the pool status ${code}, which this SDK does not know. Update @ghostbags/sdk.`,
        }),
      )
    : Result.ok({ shieldId, status });
};

const get = (
  client: GhostClientData,
  parameters: GetShieldStatusParameters,
): Promise<Result<GetShieldStatusReturnType, GetShieldStatusErrorType>> =>
  Result.gen(async function* () {
    const pool = yield* ghostPoolAddress(client);
    if (parameters.shieldId < 1n) {
      return Result.err(notFound(parameters.shieldId));
    }
    const code = yield* Result.await(readStatusCode(client, pool, parameters.shieldId));
    return statusOf(parameters.shieldId, code);
  });

export const getShieldStatus: (
  client: GhostClientData,
  parameters: GetShieldStatusParameters,
) => Promise<GetShieldStatusReturnType> = throwOnError(get);
