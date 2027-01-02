import type { Result } from "better-result";
import type { Hash, Hex } from "viem";
import type { GhostClientData } from "../client/create-ghost-client.ts";
import type { ContractNotDeployedError } from "../errors/contract-not-deployed-error.ts";
import { resolveInput } from "../send/run-merges.ts";
import type { MergeReceipt, PlanStep, RunMergesError } from "../send/run-merges.ts";
import type { SpendPathsError } from "../send/spend-paths.ts";
import { submitReadySend } from "../send/submit-ready-send.ts";
import type { LandedSend, SubmitReadySendError } from "../send/submit-ready-send.ts";
import { runPlan } from "../send/run-plan.ts";
import type { ProofStatus } from "../services/proof-watch.ts";
import { throwOnError } from "../shell/throw-on-error.ts";
import { completeSend } from "./prepare-send.ts";
import type { CompleteSendError, SendPlan } from "./prepare-send.ts";

export type { MergeReceipt, PlanStep } from "../send/run-merges.ts";

export type SendStatus = ProofStatus;

export type SubmitSendParameters = SendPlan & {
  readonly onStatus?: (status: SendStatus) => void;
  readonly onStep?: (step: PlanStep) => void;
  readonly timeoutMs?: number;
};

export type SubmitSendReturnType = {
  readonly proofHash: Hex;
  readonly nonce: bigint;
  readonly transactionHash: Hash;
  readonly blockNumber: bigint;
  readonly merges: ReadonlyArray<MergeReceipt>;
};

export type SubmitSendErrorType =
  | ContractNotDeployedError
  | RunMergesError
  | SpendPathsError
  | SubmitReadySendError;

type ReadySubmit = Extract<SubmitSendParameters, { readonly status: "ready" }>;

type MergeFirstSubmit = Extract<SubmitSendParameters, { readonly status: "merge-first" }>;

const isReadySend = (plan: SubmitSendParameters): plan is ReadySubmit => plan.status === "ready";

const submit = (
  client: GhostClientData,
  parameters: SubmitSendParameters,
): Promise<Result<SubmitSendReturnType, SubmitSendErrorType>> =>
  runPlan<ReadySubmit, MergeFirstSubmit, LandedSend, CompleteSendError, SubmitReadySendError>(
    client,
    parameters,
    {
      action: "send",
      isReady: isReadySend,
      complete: (plan, merged) =>
        completeSend(
          client,
          plan,
          plan.spends.map((input) => resolveInput(merged.notes, input)),
        ),
      submitReady: (ready, watch) => submitReadySend(client, ready, watch),
    },
  );

export const submitSend: (
  client: GhostClientData,
  parameters: SubmitSendParameters,
) => Promise<SubmitSendReturnType> = throwOnError(submit);
