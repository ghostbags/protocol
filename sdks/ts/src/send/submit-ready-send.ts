import type { TransferProof } from "@ghostbags/crypto";
import { Result } from "better-result";
import { bytesToHex, hexToBytes } from "viem";
import type { Hash, Hex } from "viem";
import type { ReadySendPlan } from "../actions/prepare-send.ts";
import { provePrivateSendResult } from "../actions/prove-private-send.ts";
import type { ProvePrivateSendErrorType } from "../actions/prove-private-send.ts";
import type { GhostClientData } from "../client/create-ghost-client.ts";
import { ghostPoolAddress } from "../contracts/ghost-pool-address.ts";
import { SendNotLandedError } from "../errors/send-not-landed-error.ts";
import { SendRejectedError } from "../errors/send-rejected-error.ts";
import type { ServiceNotConfiguredError } from "../errors/service-not-configured-error.ts";
import type { ChainError } from "../errors/to-chain-error.ts";
import type { VerifierUnavailableError } from "../errors/verifier-unavailable-error.ts";
import { findCommittedNotes, latestBlock } from "../pool/committed-notes.ts";
import { postUntilTaken, waitForLanded, waitUntilFound } from "../services/proof-watch.ts";
import type { ProofStatus, ProofWatch, WatchErrors } from "../services/proof-watch.ts";
import { verifiersOf } from "../services/verifiers-of.ts";

export type WatchOptions = {
  readonly onStatus: (status: ProofStatus) => void;
  readonly timeoutMs: number;
};

export type LandedSend = {
  readonly proofHash: Hex;
  readonly nonce: bigint;
  readonly transactionHash: Hash;
  readonly blockNumber: bigint;
};

export type SubmitReadySendError =
  | ChainError
  | ProvePrivateSendErrorType
  | SendNotLandedError
  | SendRejectedError
  | ServiceNotConfiguredError
  | VerifierUnavailableError;

const verifyBody = (plan: ReadySendPlan, proof: TransferProof): string =>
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

export const submitReadySend = async (
  client: GhostClientData,
  plan: ReadySendPlan,
  options: WatchOptions,
): Promise<Result<LandedSend, SubmitReadySendError>> =>
  Result.gen(async function* () {
    const verifiers = yield* verifiersOf(client);
    const pool = yield* ghostPoolAddress(client);
    options.onStatus({ status: "proving" });
    const proof = yield* Result.await(
      provePrivateSendResult(client, {
        bag: plan.bag,
        inputs: plan.inputs.map((input) => ({
          value: input.note.value,
          blinding: input.note.blinding,
          path: input.path,
        })),
        outputs: plan.outputs,
        asset: plan.asset,
        fee: plan.fees.network,
        memos: [hexToBytes(plan.memos[0]), hexToBytes(plan.memos[1])],
      }),
    );
    const fromBlock = yield* Result.await(latestBlock(client));
    const errors = sendErrors(proof.proofHash, options.timeoutMs);
    const watch: ProofWatch = {
      client,
      verifiers,
      proofHash: proof.proofHash,
      body: verifyBody(plan, proof),
      deadline: client.now() + options.timeoutMs,
      onStatus: options.onStatus,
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
