import { Result } from "better-result";
import type { Hash, Hex } from "viem";
import type { GhostClientData } from "../client/create-ghost-client.ts";
import type { ContractNotDeployedError } from "../errors/contract-not-deployed-error.ts";
import { readAgainUntil, resolveInput, runMerges } from "../send/run-merges.ts";
import type { MergeReceipt, PlanStep, RunMergesError } from "../send/run-merges.ts";
import type { SpendPathsError } from "../send/spend-paths.ts";
import { submitReadySend } from "../send/submit-ready-send.ts";
import type { SubmitReadySendError } from "../send/submit-ready-send.ts";
import { DEFAULT_PROOF_TIMEOUT_MS } from "../services/proof-watch.ts";
import type { ProofStatus } from "../services/proof-watch.ts";
import { throwOnError } from "../shell/throw-on-error.ts";
import { completeSend } from "./prepare-send.ts";
import type { SendPlan } from "./prepare-send.ts";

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

const nothing = (): void => undefined;

const submit = async (
  client: GhostClientData,
  parameters: SubmitSendParameters,
): Promise<Result<SubmitSendReturnType, SubmitSendErrorType>> =>
  Result.gen(async function* () {
    const watch = {
      onStatus: parameters.onStatus ?? nothing,
      timeoutMs: parameters.timeoutMs ?? DEFAULT_PROOF_TIMEOUT_MS,
    };
    const onStep = parameters.onStep ?? nothing;
    const steps = parameters.merges.length + 1;
    if (parameters.status === "ready") {
      onStep({ step: 0, steps, action: "send" });
      const landed = yield* Result.await(submitReadySend(client, parameters, watch));
      return Result.ok({ ...landed, merges: [] });
    }
    const merged = yield* Result.await(
      runMerges(client, {
        ...watch,
        bag: parameters.bag,
        state: parameters.state,
        token: parameters.token,
        asset: parameters.asset,
        merges: parameters.merges,
        onStep,
        steps,
      }),
    );
    const notes = parameters.spends.map((input) => resolveInput(merged.notes, input));
    const ready = yield* Result.await(
      readAgainUntil(client, client.now() + watch.timeoutMs, () =>
        completeSend(client, parameters, notes),
      ),
    );
    onStep({ step: steps - 1, steps, action: "send" });
    const landed = yield* Result.await(submitReadySend(client, ready, watch));
    return Result.ok({ ...landed, merges: merged.receipts });
  });

export const submitSend: (
  client: GhostClientData,
  parameters: SubmitSendParameters,
) => Promise<SubmitSendReturnType> = throwOnError(submit);
