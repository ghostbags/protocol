import { Result } from "better-result";
import type { Hex } from "viem";
import type { GhostClientData } from "../client/create-ghost-client.ts";
import type { VerifierUnavailableError } from "../errors/verifier-unavailable-error.ts";
import type { ServiceTransport } from "../transports/types.ts";
import { getProofStatus, postProof } from "./proof-status.ts";
import type { ProofStatusReply } from "./proof-status.ts";

export const DEFAULT_PROOF_TIMEOUT_MS = 120_000;
export const PROOF_POLL_MS = 500;

export type NodeStatus = "checking" | "signed" | "landed";

export type ProofStatus =
  | { readonly status: "proving" }
  | { readonly status: NodeStatus; readonly proofHash: Hex };

export type ProofRefusal = Extract<ProofStatusReply, { status: "rejected" }>;

export type ProofWatch = {
  readonly client: GhostClientData;
  readonly verifiers: ServiceTransport;
  readonly proofHash: Hex;
  readonly body: string;
  readonly deadline: number;
  readonly onStatus: (status: ProofStatus) => void;
};

export type WatchErrors<Rejected, NotLanded> = {
  readonly rejected: (refusal: ProofRefusal) => Rejected;
  readonly notLanded: (status: NodeStatus) => NotLanded;
};

const RETRY_CODES: ReadonlySet<string> = new Set([
  "ChainUnavailable",
  "LeaderUnavailable",
  "NotEnoughSignatures",
  "NotLeader",
  "PreviousResultNotLanded",
  "Unavailable",
]);

const isFinalRefusal = (reply: ProofStatusReply): reply is ProofRefusal =>
  reply.status === "rejected" && !RETRY_CODES.has(reply.code);

const needsProofAgain = (
  reply: ProofStatusReply,
): reply is Extract<ProofStatusReply, { status: "unknown" | "rejected" }> =>
  reply.status === "unknown" || reply.status === "rejected";

const nextReply = async (watch: ProofWatch, reply: ProofStatusReply): Promise<ProofStatusReply> => {
  const next = needsProofAgain(reply)
    ? await postProof(watch.verifiers, watch.body)
    : await getProofStatus(watch.verifiers, watch.proofHash);
  return next.isOk() ? next.value : reply;
};

export const postUntilTaken = async (
  watch: ProofWatch,
): Promise<Result<ProofStatusReply, VerifierUnavailableError>> => {
  for (;;) {
    const posted = await postProof(watch.verifiers, watch.body);
    if (posted.isOk() || watch.client.now() >= watch.deadline) {
      return posted;
    }
    await watch.client.sleep(PROOF_POLL_MS);
  }
};

export const waitForLanded = async <Rejected, NotLanded>(
  watch: ProofWatch,
  first: ProofStatusReply,
  errors: WatchErrors<Rejected, NotLanded>,
): Promise<Result<bigint, Rejected | NotLanded>> => {
  let reply = first;
  let shown: NodeStatus | undefined;
  for (;;) {
    if (isFinalRefusal(reply)) {
      return Result.err(errors.rejected(reply));
    }
    if (!needsProofAgain(reply) && (reply.status !== shown || reply.status === "landed")) {
      shown = reply.status;
      watch.onStatus({ status: reply.status, proofHash: watch.proofHash });
    }
    if (reply.status === "landed") {
      return Result.ok(reply.nonce);
    }
    if (watch.client.now() >= watch.deadline) {
      return Result.err(errors.notLanded(shown ?? "checking"));
    }
    await watch.client.sleep(PROOF_POLL_MS);
    reply = await nextReply(watch, reply);
  }
};

const isShortChainFailure = (error: { readonly _tag: string }): boolean =>
  error._tag === "RpcRequestError";

export const waitUntilFound = async <Found, E extends { readonly _tag: string }, NotLanded>(
  watch: ProofWatch,
  find: () => Promise<Result<Found | undefined, E>>,
  notLanded: (status: NodeStatus) => NotLanded,
): Promise<Result<Found, E | NotLanded>> => {
  for (;;) {
    const found = await find();
    if (
      found.isErr() &&
      (!isShortChainFailure(found.error) || watch.client.now() >= watch.deadline)
    ) {
      return Result.err(found.error);
    }
    if (found.isErr()) {
      await watch.client.sleep(PROOF_POLL_MS);
      continue;
    }
    if (found.value !== undefined) {
      return Result.ok(found.value);
    }
    if (watch.client.now() >= watch.deadline) {
      return Result.err(notLanded("landed"));
    }
    await watch.client.sleep(PROOF_POLL_MS);
  }
};
