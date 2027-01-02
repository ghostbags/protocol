import { PROVER_ENTROPY_BYTES, transferWitness } from "@ghostbags/crypto";
import type {
  Bag,
  CryptoNotLoadedError,
  InvalidPrivateSendError,
  NewNote,
  PrivateSendMemos,
  SpentNote,
  TransferProof,
  ValueNotConservedError,
} from "@ghostbags/crypto";
import { Result } from "better-result";
import type { GhostClientData } from "../client/create-ghost-client.ts";
import { checkSpendingKey } from "../bag/check-spending-key.ts";
import type { NoSpendingKeyError } from "../errors/no-spending-key-error.ts";
import { ghostPoolAddress } from "../contracts/ghost-pool-address.ts";
import type { ContractNotDeployedError } from "../errors/contract-not-deployed-error.ts";
import { runProver } from "../prover/run-prover.ts";
import type { RunProverError } from "../prover/run-prover.ts";
import { throwOnError } from "../shell/throw-on-error.ts";

export type ProvePrivateSendParameters = {
  readonly bag: Bag;
  readonly inputs: ReadonlyArray<SpentNote>;
  readonly outputs: ReadonlyArray<NewNote>;
  readonly asset: number;
  readonly fee: bigint;
  readonly memos: PrivateSendMemos;
};

export type ProvePrivateSendReturnType = TransferProof;

export type ProvePrivateSendErrorType =
  | ContractNotDeployedError
  | CryptoNotLoadedError
  | InvalidPrivateSendError
  | NoSpendingKeyError
  | RunProverError
  | ValueNotConservedError;

export const provePrivateSendResult = async (
  client: GhostClientData,
  parameters: ProvePrivateSendParameters,
): Promise<Result<TransferProof, ProvePrivateSendErrorType>> =>
  Result.gen(async function* () {
    yield* checkSpendingKey(parameters.bag, "make a private send proof");
    const pool = yield* ghostPoolAddress(client);
    const witness = yield* transferWitness({
      chainId: BigInt(client.chain.id),
      pool,
      spendingKey: parameters.bag.spendingKey,
      inputs: parameters.inputs,
      outputs: parameters.outputs,
      asset: parameters.asset,
      fee: parameters.fee,
      memos: parameters.memos,
      randomBytes: client.randomBytes,
    });
    const entropy = Uint8Array.from(client.randomBytes(PROVER_ENTROPY_BYTES));
    const proof = yield* Result.await(runProver(client.prover, witness, entropy));
    return Result.ok(proof);
  });

export const provePrivateSend: (
  client: GhostClientData,
  parameters: ProvePrivateSendParameters,
) => Promise<ProvePrivateSendReturnType> = throwOnError(provePrivateSendResult);
