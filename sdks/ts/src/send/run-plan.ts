import type { Result } from "better-result";
import type { Bag } from "@ghostbags/crypto";
import type { BagState } from "../bag/bag-state.ts";
import type { Merge } from "../bag/plan-merges.ts";
import type { Address } from "../chains/types.ts";
import type { GhostClientData } from "../client/create-ghost-client.ts";
import { DEFAULT_PROOF_TIMEOUT_MS } from "../services/proof-watch.ts";
import type { ProofStatus } from "../services/proof-watch.ts";
import { readAgainUntil, runMerges } from "./run-merges.ts";
import type { MergedNotes, MergeReceipt, PlanStep, RunMergesError } from "./run-merges.ts";
import type { WatchOptions } from "./submit-ready-send.ts";

export type RunnablePlan = {
  readonly status: "ready" | "merge-first";
  readonly bag: Bag;
  readonly state: BagState;
  readonly token: Address;
  readonly asset: number;
  readonly merges: ReadonlyArray<Merge>;
  readonly onStatus?: (status: ProofStatus) => void;
  readonly onStep?: (step: PlanStep) => void;
  readonly timeoutMs?: number;
};

export type PlanSteps<Ready, MergeFirst, Landed, CompleteError, SubmitError> = {
  readonly action: PlanStep["action"];
  readonly isReady: (plan: Ready | MergeFirst) => plan is Ready;
  readonly complete: (
    plan: MergeFirst,
    merged: MergedNotes,
  ) => Promise<Result<Ready, CompleteError>>;
  readonly submitReady: (ready: Ready, watch: WatchOptions) => Promise<Result<Landed, SubmitError>>;
};

export type RanPlan<Landed> = Landed & { readonly merges: ReadonlyArray<MergeReceipt> };

const nothing = (): void => undefined;

export const runPlan = async <
  Ready extends RunnablePlan,
  MergeFirst extends RunnablePlan,
  Landed,
  CompleteError extends { readonly _tag: string },
  SubmitError,
>(
  client: GhostClientData,
  plan: Ready | MergeFirst,
  steps: PlanSteps<Ready, MergeFirst, Landed, CompleteError, SubmitError>,
): Promise<Result<RanPlan<Landed>, CompleteError | SubmitError | RunMergesError>> => {
  const watch: WatchOptions = {
    onStatus: plan.onStatus ?? nothing,
    timeoutMs: plan.timeoutMs ?? DEFAULT_PROOF_TIMEOUT_MS,
  };
  const onStep = plan.onStep ?? nothing;
  const count = plan.merges.length + 1;
  if (steps.isReady(plan)) {
    onStep({ step: 0, steps: count, action: steps.action });
    return (await steps.submitReady(plan, watch)).map((landed) => ({ ...landed, merges: [] }));
  }
  const merged = await runMerges(client, {
    ...watch,
    bag: plan.bag,
    state: plan.state,
    token: plan.token,
    asset: plan.asset,
    merges: plan.merges,
    onStep,
    steps: count,
  });
  if (merged.isErr()) {
    return merged;
  }
  const ready = await readAgainUntil(client, client.now() + watch.timeoutMs, () =>
    steps.complete(plan, merged.value),
  );
  if (ready.isErr()) {
    return ready;
  }
  onStep({ step: count - 1, steps: count, action: steps.action });
  return (await steps.submitReady(ready.value, watch)).map((landed) => ({
    ...landed,
    merges: merged.value.receipts,
  }));
};
