import type { CommittableShield, SignedResultFields } from "@ghostbags/crypto";
import { commitShieldsResult } from "@ghostbags/crypto";
import { Result } from "better-result";
import type { Address, Hex } from "viem";
import type { ChainReadError } from "../indexer/log-follower.ts";
import type { PoolView } from "./pool-view.ts";
import { findShield } from "./pool-view.ts";
import type { BuildResult, Json, ResultRequest } from "./result.ts";
import { ResultBuildError } from "./result.ts";

export type PoolState = {
  readonly nonce: bigint;
  readonly root: Hex;
};

export type CommitShieldsDeps = {
  readonly chainId: bigint;
  readonly pool: Address;
  readonly view: () => PoolView;
  readonly readState: () => Promise<Result<PoolState, ChainReadError>>;
};

const DECIMAL = /^[1-9][0-9]*$/;

const cannotBuild = (message: string, cause?: unknown): ResultBuildError =>
  new ResultBuildError({ kind: "commitShields", message, cause });

export const commitShieldsRequest = (shieldIds: ReadonlyArray<bigint>): ResultRequest => ({
  kind: "commitShields",
  input: { shieldIds: shieldIds.map((shieldId) => shieldId.toString()) },
});

const isDecimalList = (value: Json): value is ReadonlyArray<string> =>
  Array.isArray(value) &&
  value.length > 0 &&
  value.every((item) => typeof item === "string" && DECIMAL.test(item));

export const parseCommitShieldsInput = (
  input: Json,
): Result<ReadonlyArray<bigint>, ResultBuildError> => {
  const list =
    typeof input === "object" && input !== null && !Array.isArray(input) && "shieldIds" in input
      ? input.shieldIds
      : undefined;
  if (list === undefined || !isDecimalList(list)) {
    return Result.err(
      cannotBuild('The input of a commitShields result is { "shieldIds": ["1", "2", …] }.'),
    );
  }
  const ids = list.map(BigInt);
  const ascending = ids.every((id, at) => at === 0 || id > (ids[at - 1] ?? 0n));
  return ascending
    ? Result.ok(ids)
    : Result.err(cannotBuild("The shield IDs of a commitShields result are in ascending order."));
};

const bare = (value: Hex): string => value.slice(2).toLowerCase();

const checkInSync = (view: PoolView, state: PoolState): Result<PoolView, ResultBuildError> => {
  if (view.notes.status === "diverged") {
    return Result.err(
      cannotBuild(`The note tree of this node stopped: ${view.notes.divergence.message}`),
    );
  }
  return bare(view.notes.root) === bare(state.root)
    ? Result.ok(view)
    : Result.err(
        cannotBuild(
          `This node has not read the Pool logs up to the current root ${state.root} yet. Try again later.`,
        ),
      );
};

const approvedShield = (
  view: PoolView,
  shieldId: bigint,
): Result<CommittableShield, ResultBuildError> => {
  const entry = findShield(view, shieldId);
  if (entry === undefined) {
    return Result.err(cannotBuild(`This node has not seen shield ${shieldId} in the Pool logs.`));
  }
  if (entry.state !== "approved") {
    return Result.err(
      cannotBuild(
        `Shield ${shieldId} is ${entry.state}, and only an approved shield becomes a note.`,
      ),
    );
  }
  const { state: _state, ...shield } = entry;
  return Result.ok(shield);
};

const readState = async (deps: CommitShieldsDeps): Promise<Result<PoolState, ResultBuildError>> =>
  (await deps.readState()).mapError((error) => cannotBuild(error.message, error));

export const buildCommitShields =
  (deps: CommitShieldsDeps): BuildResult =>
  (request) =>
    Result.gen(async function* () {
      const shieldIds = yield* parseCommitShieldsInput(request.input);
      const state = yield* Result.await(readState(deps));
      const view = yield* checkInSync(deps.view(), state);
      const shields = yield* Result.all(
        shieldIds.map((shieldId) => approvedShield(view, shieldId)),
      );
      const built = yield* commitShieldsResult({
        chainId: deps.chainId,
        pool: deps.pool,
        nonce: state.nonce,
        tree: view.notes.tree,
        shields,
      }).mapError((error) => cannotBuild(error.message, error));
      const fields: SignedResultFields = built.fields;
      return Result.ok(fields);
    });
