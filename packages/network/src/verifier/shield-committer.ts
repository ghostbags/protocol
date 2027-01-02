import type { PoolView } from "./pool-view.ts";
import { shieldsToCommit } from "./pool-view.ts";
import { commitShieldsRequest } from "./commit-shields.ts";
import type { SubmitResult } from "./leader.ts";

export type CommitOutcome =
  | {
      readonly status: "committed";
      readonly shieldIds: ReadonlyArray<bigint>;
      readonly nonce: bigint;
    }
  | {
      readonly status: "failed";
      readonly shieldIds: ReadonlyArray<bigint>;
      readonly reason: string;
    };

export type ShieldCommitterDeps = {
  readonly view: () => PoolView;
  readonly submit: SubmitResult;
  readonly maxBatch: number;
  readonly intervalMs: number;
  readonly onOutcome: (outcome: CommitOutcome) => void;
};

export type ShieldCommitter = {
  readonly stop: () => Promise<void>;
};

const commitOnce = async (deps: ShieldCommitterDeps): Promise<void> => {
  const shieldIds = shieldsToCommit(deps.view(), deps.maxBatch);
  if (shieldIds.length === 0) {
    return;
  }
  const submitted = await deps.submit(commitShieldsRequest(shieldIds));
  deps.onOutcome(
    submitted.match({
      ok: (result): CommitOutcome => ({
        status: "committed",
        shieldIds,
        nonce: result.fields.nonce,
      }),
      err: (error): CommitOutcome => ({ status: "failed", shieldIds, reason: error.message }),
    }),
  );
};

export const startShieldCommitter = (deps: ShieldCommitterDeps): ShieldCommitter => {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running: Promise<void> = Promise.resolve();

  const tick = async (): Promise<void> => {
    await commitOnce(deps);
    if (!stopped) {
      timer = setTimeout(() => {
        running = tick();
      }, deps.intervalMs);
    }
  };

  timer = setTimeout(() => {
    running = tick();
  }, deps.intervalMs);

  return {
    stop: async () => {
      stopped = true;
      clearTimeout(timer);
      await running;
    },
  };
};
