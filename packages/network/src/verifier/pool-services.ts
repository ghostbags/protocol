import { Result } from "better-result";
import type { CommitShieldsDeps } from "./commit-shields.ts";
import { buildCommitShields } from "./commit-shields.ts";
import type { LandResult, ResultServices } from "./leader.ts";
import { ResultNotLandedError } from "./leader.ts";
import type { BuildResult } from "./result.ts";
import type { TransactDeps } from "./transact.ts";
import { buildTransact } from "./transact.ts";

export type Sleep = (ms: number) => Promise<void>;

export type PoolServicesDeps = CommitShieldsDeps & {
  readonly transact: TransactDeps;
  readonly pollMs: number;
  readonly landTimeoutMs: number;
  readonly now: () => number;
  readonly sleep: Sleep;
};

export const sleep: Sleep = (ms) =>
  new Promise((done) => {
    setTimeout(done, ms);
  });

const buildPoolResult = (deps: PoolServicesDeps): BuildResult => {
  const commitShields = buildCommitShields(deps);
  const transact = buildTransact(deps.transact);
  return (request) => {
    const { kind } = request;
    switch (kind) {
      case "commitShields":
        return commitShields(request);
      case "transact":
        return transact(request);
      default: {
        const unreachable: never = kind;
        return unreachable;
      }
    }
  };
};

const waitForNonce =
  (deps: PoolServicesDeps): LandResult =>
  async (result) => {
    const deadline = deps.now() + deps.landTimeoutMs;
    for (;;) {
      const state = await deps.readState();
      if (state.isOk() && state.value.nonce > result.fields.nonce) {
        return Result.ok();
      }
      if (deps.now() >= deadline) {
        return Result.err(
          new ResultNotLandedError({
            nonce: result.fields.nonce,
            message: `The Pool nonce did not pass ${result.fields.nonce} in ${deps.landTimeoutMs} ms, so the result with this nonce has not landed yet.`,
            cause: state.isErr() ? state.error : undefined,
          }),
        );
      }
      await deps.sleep(deps.pollMs);
    }
  };

export const poolResultServices = (deps: PoolServicesDeps): ResultServices => ({
  build: buildPoolResult(deps),
  land: waitForNonce(deps),
  pool: { chainId: deps.chainId, address: deps.pool },
});
