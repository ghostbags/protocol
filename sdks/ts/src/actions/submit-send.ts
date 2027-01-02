import type { TransferProof } from "@ghostbags/crypto";
import { Result } from "better-result";
import { bytesToHex, hexToBytes } from "viem";
import type { Hash, Hex } from "viem";
import type { GhostClientData } from "../client/create-ghost-client.ts";
import { ghostPoolAddress } from "../contracts/ghost-pool-address.ts";
import { SendNotLandedError } from "../errors/send-not-landed-error.ts";
import { SendRejectedError } from "../errors/send-rejected-error.ts";
import type { ServiceNotConfiguredError } from "../errors/service-not-configured-error.ts";
import type { ChainError } from "../errors/to-chain-error.ts";
import type { VerifierUnavailableError } from "../errors/verifier-unavailable-error.ts";
import { findCommittedNotes, latestBlock } from "../pool/committed-notes.ts";
import {
  DEFAULT_PROOF_TIMEOUT_MS,
  postUntilTaken,
  waitForLanded,
  waitUntilFound,
} from "../services/proof-watch.ts";
import type { ProofStatus, ProofWatch, WatchErrors } from "../services/proof-watch.ts";
import { verifiersOf } from "../services/verifiers-of.ts";
import { throwOnError } from "../shell/throw-on-error.ts";
import type { SendPlan } from "./prepare-send.ts";
import { provePrivateSendResult } from "./prove-private-send.ts";
import type { ProvePrivateSendErrorType } from "./prove-private-send.ts";

export type SendStatus = ProofStatus;

export type SubmitSendParameters = SendPlan & {
  readonly onStatus?: (status: SendStatus) => void;
  readonly timeoutMs?: number;
};

export type SubmitSendReturnType = {
  readonly proofHash: Hex;
  readonly nonce: bigint;
  readonly transactionHash: Hash;
  readonly blockNumber: bigint;
};

export type SubmitSendErrorType =
  | ChainError
  | ProvePrivateSendErrorType
  | SendNotLandedError
  | SendRejectedError
  | ServiceNotConfiguredError
  | VerifierUnavailableError;

const verifyBody = (plan: SendPlan, proof: TransferProof): string =>
  JSON.stringify({
    proof: bytesToHex(proof.proof),
    statement: proof.statement,
    memos: plan.memos,
    token: plan.token,
  });

const sendErrors = (
  proofHash: Hex,
  timeoutMs: number,
): WatchErrors<SendRejectedError, SendNotLandedError> => ({
  rejected: (refusal) =>
    new SendRejectedError({
      proofHash,
      code: refusal.code,
      message: `The verifier nodes refused the send (${refusal.code}: ${refusal.message}). The notes are not spent. Scan the Bag and prepare the send again.`,
    }),
  notLanded: (status) =>
    new SendNotLandedError({
      proofHash,
      status,
      timeoutMs,
      message: `The send was not in a block after ${timeoutMs} ms (last status: ${status}). A signed result can still land later, so scan the Bag before you spend these notes again.`,
    }),
});

const noStatus = (): void => undefined;

const submit = async (
  client: GhostClientData,
  parameters: SubmitSendParameters,
): Promise<Result<SubmitSendReturnType, SubmitSendErrorType>> =>
  Result.gen(async function* () {
    const onStatus = parameters.onStatus ?? noStatus;
    const timeoutMs = parameters.timeoutMs ?? DEFAULT_PROOF_TIMEOUT_MS;
    const verifiers = yield* verifiersOf(client);
    const pool = yield* ghostPoolAddress(client);
    onStatus({ status: "proving" });
    const proof = yield* Result.await(
      provePrivateSendResult(client, {
        bag: parameters.bag,
        inputs: parameters.inputs.map((input) => ({
          value: input.note.value,
          blinding: input.note.blinding,
          path: input.path,
        })),
        outputs: parameters.outputs,
        asset: parameters.asset,
        fee: parameters.fees.network,
        memos: [hexToBytes(parameters.memos[0]), hexToBytes(parameters.memos[1])],
      }),
    );
    const fromBlock = yield* Result.await(latestBlock(client));
    const errors = sendErrors(proof.proofHash, timeoutMs);
    const watch: ProofWatch = {
      client,
      verifiers,
      proofHash: proof.proofHash,
      body: verifyBody(parameters, proof),
      deadline: client.now() + timeoutMs,
      onStatus,
    };
    const first = yield* Result.await(postUntilTaken(watch));
    const nonce = yield* Result.await(waitForLanded(watch, first, errors));
    const [commitment] = proof.statement.commitments;
    const committed = yield* Result.await(
      waitUntilFound(
        watch,
        () => findCommittedNotes(client, pool, fromBlock, `0x${commitment ?? ""}`),
        errors.notLanded,
      ),
    );
    return Result.ok({
      proofHash: proof.proofHash,
      nonce,
      transactionHash: committed.transactionHash,
      blockNumber: committed.blockNumber,
    });
  });

export const submitSend: (
  client: GhostClientData,
  parameters: SubmitSendParameters,
) => Promise<SubmitSendReturnType> = throwOnError(submit);
