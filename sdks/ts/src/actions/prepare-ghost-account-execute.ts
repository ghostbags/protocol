import {
  accountExecuteDigest,
  accountExecuteSignature,
  signWithAccountKey,
} from "@ghostbags/crypto";
import type { AccountCall, AccountKey, DigestFieldError } from "@ghostbags/crypto";
import { Result } from "better-result";
import { bytesToHex, hexToBytes } from "viem";
import type { Hex } from "viem";
import type { Address } from "../chains/types.ts";
import type { GhostClientData } from "../client/create-ghost-client.ts";
import { readGhostAccount } from "../contracts/read-ghost-account.ts";
import type { GhostAccountState } from "../contracts/read-ghost-account.ts";
import type { ContractNotDeployedError } from "../errors/contract-not-deployed-error.ts";
import { GhostAccountNotDeployedError } from "../errors/ghost-account-not-deployed-error.ts";
import type { InvalidAccountKeyError } from "../errors/invalid-account-key-error.ts";
import { InvalidGhostAccountCallError } from "../errors/invalid-ghost-account-call-error.ts";
import type { ChainError } from "../errors/to-chain-error.ts";
import { throwOnError } from "../shell/throw-on-error.ts";

export type PrepareGhostAccountExecuteParameters = {
  readonly accountKey: AccountKey;
  readonly to: Address;
  readonly value?: bigint;
  readonly data?: Hex;
  readonly account?: Address;
};

export type GhostAccountCall = AccountCall;

export type GhostAccountExecutePlan = {
  readonly ghostAccount: Address;
  readonly call: GhostAccountCall;
  readonly nonce: bigint;
  readonly digest: Hex;
  readonly publicKey: Hex;
  readonly signature: Hex;
  readonly account?: Address;
};

export type PrepareGhostAccountExecuteReturnType = GhostAccountExecutePlan;

export type PrepareGhostAccountExecuteErrorType =
  | ChainError
  | ContractNotDeployedError
  | GhostAccountNotDeployedError
  | InvalidAccountKeyError
  | InvalidGhostAccountCallError;

const toCallError = ({
  field,
  message,
}: Pick<DigestFieldError, "field" | "message">): InvalidGhostAccountCallError =>
  new InvalidGhostAccountCallError({ field, message });

const callOf = (parameters: PrepareGhostAccountExecuteParameters): GhostAccountCall => ({
  to: parameters.to,
  value: parameters.value ?? 0n,
  data: parameters.data ?? "0x",
});

const deployed = (
  state: GhostAccountState,
): Result<GhostAccountState, GhostAccountNotDeployedError> =>
  state.deployed
    ? Result.ok(state)
    : Result.err(
        new GhostAccountNotDeployedError({
          ghostAccount: state.address,
          message: `The GhostAccount ${state.address} is not deployed yet. Deploy it with prepareDeployGhostAccount first.`,
        }),
      );

const checkCall = (
  chainId: number,
  call: GhostAccountCall,
): Result<GhostAccountCall, InvalidGhostAccountCallError> =>
  accountExecuteDigest({
    chainId: BigInt(chainId),
    account: "0x0000000000000000000000000000000000000000",
    call,
    nonce: 0n,
  })
    .map(() => call)
    .mapError(toCallError);

const withAccount = (
  plan: GhostAccountExecutePlan,
  account: Address | undefined,
): GhostAccountExecutePlan => (account === undefined ? plan : { ...plan, account });

const prepare = async (
  client: GhostClientData,
  parameters: PrepareGhostAccountExecuteParameters,
): Promise<Result<GhostAccountExecutePlan, PrepareGhostAccountExecuteErrorType>> =>
  Result.gen(async function* () {
    const call = yield* checkCall(client.chain.id, callOf(parameters));
    const state = yield* Result.await(
      readGhostAccount(client, parameters.accountKey.publicKeyHash),
    );
    const ghostAccount = yield* deployed(state);
    const digest = yield* accountExecuteDigest({
      chainId: BigInt(client.chain.id),
      account: ghostAccount.address,
      call,
      nonce: ghostAccount.nonce,
    }).mapError(toCallError);
    const signed = yield* signWithAccountKey(parameters.accountKey, hexToBytes(digest));
    const plan: GhostAccountExecutePlan = {
      ghostAccount: ghostAccount.address,
      call,
      nonce: ghostAccount.nonce,
      digest,
      publicKey: bytesToHex(parameters.accountKey.publicKey),
      signature: accountExecuteSignature(parameters.accountKey.publicKey, signed.signature),
    };
    return Result.ok(withAccount(plan, parameters.account));
  });

export const prepareGhostAccountExecute: (
  client: GhostClientData,
  parameters: PrepareGhostAccountExecuteParameters,
) => Promise<PrepareGhostAccountExecuteReturnType> = throwOnError(prepare);
