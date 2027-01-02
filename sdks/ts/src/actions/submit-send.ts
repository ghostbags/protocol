import type { TransferProof } from "@ghostbags/crypto";
import { Result } from "better-result";
import { bytesToHex, hexToBytes } from "viem";
import type { Hash, Hex } from "viem";
import type { Address } from "../chains/types.ts";
import type { GhostClientData } from "../client/create-ghost-client.ts";
import { ghostPoolAddress } from "../contracts/ghost-pool-address.ts";
import { SendNotLandedError } from "../errors/send-not-landed-error.ts";
import { SendRejectedError } from "../errors/send-rejected-error.ts";
import type { ServiceNotConfiguredError } from "../errors/service-not-configured-error.ts";
import type { ChainError } from "../errors/to-chain-error.ts";
import type { VerifierUnavailableError } from "../errors/verifier-unavailable-error.ts";
import { findCommittedNotes, latestBlock } from "../pool/committed-notes.ts";
import type { CommittedNotes } from "../pool/committed-notes.ts";
import { getProofStatus, postProof } from "../services/proof-status.ts";
import type { ProofStatusReply } from "../services/proof-status.ts";
import { verifiersOf } from "../services/verifiers-of.ts";
import { throwOnError } from "../shell/throw-on-error.ts";
import type { ServiceTransport } from "../transports/types.ts";
import type { SendPlan } from "./prepare-send.ts";
import { provePrivateSendResult } from "./prove-private-send.ts";
import type { ProvePrivateSendErrorType } from "./prove-private-send.ts";

export const DEFAULT_SEND_TIMEOUT_MS = 120_000;
export const SEND_POLL_MS = 500;

export type SendStatus =
  | { readonly status: "proving" }
  | { readonly status: "checking" | "signed" | "landed"; readonly proofHash: Hex };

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

type Waiting = "checking" | "signed" | "landed";

type Watch = {
  readonly client: GhostClientData;
  readonly verifiers: ServiceTransport;
  readonly pool: Address;
  readonly proof: TransferProof;
  readonly body: string;
  readonly fromBlock: bigint;
  readonly deadline: number;
  readonly timeoutMs: number;
  readonly onStatus: (status: SendStatus) => void;
};

const verifyBody = (plan: SendPlan, proof: TransferProof): string =>
  JSON.stringify({
    proof: bytesToHex(proof.proof),
    statement: proof.statement,
    memos: plan.memos,
    token: plan.token,
  });

const rejected = (
  proofHash: Hex,
  reply: Extract<ProofStatusReply, { status: "rejected" }>,
): SendRejectedError =>
  new SendRejectedError({
    proofHash,
    code: reply.code,
    message: `The verifier nodes refused the send (${reply.code}: ${reply.message}). The notes are not spent. Scan the Bag and prepare the send again.`,
  });

const notLanded = (watch: Watch, status: Waiting): SendNotLandedError =>
  new SendNotLandedError({
    proofHash: watch.proof.proofHash,
    status,
    timeoutMs: watch.timeoutMs,
    message: `The send was not in a block after ${watch.timeoutMs} ms (last status: ${status}). A signed result can still land later, so scan the Bag before you spend these notes again.`,
  });

const RETRY_CODES: ReadonlySet<string> = new Set([
  "ChainUnavailable",
  "LeaderUnavailable",
  "NotEnoughSignatures",
  "NotLeader",
  "PreviousResultNotLanded",
  "Unavailable",
]);

const isFinalRefusal = (
  reply: ProofStatusReply,
): reply is Extract<ProofStatusReply, { status: "rejected" }> =>
  reply.status === "rejected" && !RETRY_CODES.has(reply.code);

const needsProofAgain = (
  reply: ProofStatusReply,
): reply is Extract<ProofStatusReply, { status: "unknown" | "rejected" }> =>
  reply.status === "unknown" || reply.status === "rejected";

const nextReply = async (watch: Watch, reply: ProofStatusReply): Promise<ProofStatusReply> => {
  const next = needsProofAgain(reply)
    ? await postProof(watch.verifiers, watch.body)
    : await getProofStatus(watch.verifiers, watch.proof.proofHash);
  return next.isOk() ? next.value : reply;
};

const postUntilTaken = async (
  watch: Watch,
): Promise<Result<ProofStatusReply, VerifierUnavailableError>> => {
  for (;;) {
    const posted = await postProof(watch.verifiers, watch.body);
    if (posted.isOk() || watch.client.now() >= watch.deadline) {
      return posted;
    }
    await watch.client.sleep(SEND_POLL_MS);
  }
};

const waitForLanded = async (
  watch: Watch,
  first: ProofStatusReply,
): Promise<Result<bigint, SendRejectedError | SendNotLandedError>> => {
  let reply = first;
  let shown: Waiting | undefined;
  for (;;) {
    if (isFinalRefusal(reply)) {
      return Result.err(rejected(watch.proof.proofHash, reply));
    }
    if (!needsProofAgain(reply) && (reply.status !== shown || reply.status === "landed")) {
      shown = reply.status;
      watch.onStatus({ status: reply.status, proofHash: watch.proof.proofHash });
    }
    if (reply.status === "landed") {
      return Result.ok(reply.nonce);
    }
    if (watch.client.now() >= watch.deadline) {
      return Result.err(notLanded(watch, shown ?? "checking"));
    }
    await watch.client.sleep(SEND_POLL_MS);
    reply = await nextReply(watch, reply);
  }
};

const findTransaction = async (
  watch: Watch,
): Promise<Result<CommittedNotes, ChainError | SendNotLandedError>> => {
  const [commitment] = watch.proof.statement.commitments;
  for (;;) {
    const found = await findCommittedNotes(
      watch.client,
      watch.pool,
      watch.fromBlock,
      `0x${commitment ?? ""}`,
    );
    if (found.isErr()) {
      return Result.err(found.error);
    }
    if (found.value !== undefined) {
      return Result.ok(found.value);
    }
    if (watch.client.now() >= watch.deadline) {
      return Result.err(notLanded(watch, "landed"));
    }
    await watch.client.sleep(SEND_POLL_MS);
  }
};

const noStatus = (): void => undefined;

const submit = async (
  client: GhostClientData,
  parameters: SubmitSendParameters,
): Promise<Result<SubmitSendReturnType, SubmitSendErrorType>> =>
  Result.gen(async function* () {
    const onStatus = parameters.onStatus ?? noStatus;
    const timeoutMs = parameters.timeoutMs ?? DEFAULT_SEND_TIMEOUT_MS;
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
    const watch: Watch = {
      client,
      verifiers,
      pool,
      proof,
      body: verifyBody(parameters, proof),
      fromBlock,
      deadline: client.now() + timeoutMs,
      timeoutMs,
      onStatus,
    };
    const first = yield* Result.await(postUntilTaken(watch));
    const nonce = yield* Result.await(waitForLanded(watch, first));
    const committed = yield* Result.await(findTransaction(watch));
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
