import type { ScreeningDecision } from "@ghostbags/crypto";
import { Result } from "better-result";
import type { Hex } from "viem";
import { oneAtATime } from "../shared/one-at-a-time.ts";
import type { ScreeningPlan } from "./batches.ts";
import { planBatches } from "./batches.ts";
import type { ScreenedShield, ScreeningPoolReader, SendScreeningBatch } from "./pool.ts";
import type { SanctionsList } from "./sanctions-list.ts";
import type { SignScreeningBatch } from "./signer.ts";

export type ScreeningOutcome =
  | (ScreeningPlan & { readonly status: "sent"; readonly txHash: Hex })
  | (ScreeningPlan & { readonly status: "failed"; readonly reason: string });

export type RoundReport =
  | { readonly status: "no-list" }
  | { readonly status: "chain-error"; readonly message: string }
  | { readonly status: "done"; readonly shieldCount: bigint; readonly batches: number };

export type Decided = {
  readonly decision: ScreeningDecision;
  readonly txHash: Hex;
};

export type ScreenerDeps = {
  readonly pool: ScreeningPoolReader;
  readonly send: SendScreeningBatch;
  readonly sign: SignScreeningBatch;
  readonly list: () => SanctionsList | undefined;
  readonly maxBatch: number;
  readonly onOutcome: (outcome: ScreeningOutcome) => void;
};

export type Screener = {
  readonly round: () => Promise<RoundReport>;
  readonly decision: (shieldId: bigint) => Decided | undefined;
  readonly lastReport: () => RoundReport | undefined;
};

const idsFrom = (first: bigint, last: bigint): ReadonlyArray<bigint> =>
  first > last
    ? []
    : Array.from({ length: Number(last - first + 1n) }, (_, at) => first + BigInt(at));

const firstWaiting = (shields: ReadonlyArray<ScreenedShield>, count: bigint): bigint =>
  shields.find((shield) => shield.state === "waiting")?.id ?? count + 1n;

export const createScreener = (deps: ScreenerDeps): Screener => {
  let firstOpen = 1n;
  let decided: ReadonlyMap<bigint, Decided> = new Map();
  let last: RoundReport | undefined;
  const exclusive = oneAtATime();

  const readShields = async (
    count: bigint,
  ): Promise<Result<ReadonlyArray<ScreenedShield>, { readonly message: string }>> =>
    Result.all(await Promise.all(idsFrom(firstOpen, count).map((id) => deps.pool.shield(id))));

  const decide = async (plan: ScreeningPlan): Promise<ScreeningOutcome> => {
    const sent = await Result.gen(async function* () {
      const signature = yield* deps.sign(plan);
      return Result.ok(yield* Result.await(deps.send(plan, signature)));
    });
    return sent.match({
      ok: ({ txHash }): ScreeningOutcome => ({ ...plan, status: "sent", txHash }),
      err: (error): ScreeningOutcome => ({ ...plan, status: "failed", reason: error.message }),
    });
  };

  const record = (outcome: ScreeningOutcome): void => {
    if (outcome.status === "sent") {
      decided = new Map([
        ...decided,
        ...outcome.shieldIds.map((id): [bigint, Decided] => [
          id,
          { decision: outcome.decision, txHash: outcome.txHash },
        ]),
      ]);
    }
    deps.onOutcome(outcome);
  };

  const screen = async (list: SanctionsList): Promise<RoundReport> => {
    const counted = await deps.pool.shieldCount();
    if (counted.isErr()) {
      return { status: "chain-error", message: counted.error.message };
    }
    const shields = await readShields(counted.value);
    if (shields.isErr()) {
      return { status: "chain-error", message: shields.error.message };
    }
    const waiting = shields.value.filter(
      (shield) => shield.state === "waiting" && !decided.has(shield.id),
    );
    const plans = planBatches(waiting, list, deps.maxBatch);
    for (const plan of plans) {
      record(await decide(plan));
    }
    firstOpen = firstWaiting(shields.value, counted.value);
    return { status: "done", shieldCount: counted.value, batches: plans.length };
  };

  const round = (): Promise<RoundReport> =>
    exclusive(async () => {
      const list = deps.list();
      last = list === undefined ? { status: "no-list" } : await screen(list);
      return last;
    });

  return {
    round,
    decision: (shieldId) => decided.get(shieldId),
    lastReport: () => last,
  };
};
