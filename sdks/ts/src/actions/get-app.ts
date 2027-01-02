import { Result } from "better-result";
import type { GhostClientData } from "../client/create-ghost-client.ts";
import { ghostPassAddress } from "../contracts/ghost-pass-address.ts";
import { readApp } from "../contracts/read-app.ts";
import type { AppState } from "../contracts/read-app.ts";
import type { ContractNotDeployedError } from "../errors/contract-not-deployed-error.ts";
import type { ChainError } from "../errors/to-chain-error.ts";
import type { UnknownAppError } from "../errors/unknown-app-error.ts";
import { throwOnError } from "../shell/throw-on-error.ts";

export type { PendingFeeIncrease } from "../contracts/read-app.ts";

export type GetAppParameters = {
  readonly appId: number;
};

export type GetAppReturnType = AppState;

export type GetAppErrorType = ChainError | ContractNotDeployedError | UnknownAppError;

const get = async (
  client: GhostClientData,
  parameters: GetAppParameters,
): Promise<Result<GetAppReturnType, GetAppErrorType>> =>
  Result.gen(async function* () {
    const ghostPass = yield* ghostPassAddress(client);
    const app = yield* Result.await(readApp(client, ghostPass, parameters.appId));
    return Result.ok(app);
  });

export const getApp: (
  client: GhostClientData,
  parameters: GetAppParameters,
) => Promise<GetAppReturnType> = throwOnError(get);
