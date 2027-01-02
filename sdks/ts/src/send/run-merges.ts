import type { Bag, NewNote } from "@ghostbags/crypto";
import { panic, Result } from "better-result";
import type { PrepareSendErrorType } from "../actions/prepare-send.ts";
import { prepareFixedSend } from "../actions/prepare-send.ts";
import { scanBagResult } from "../actions/scan-bag.ts";
import type { ScanBagErrorType } from "../actions/scan-bag.ts";
import type { BagNote, BagState } from "../bag/bag-state.ts";
import type { Merge, MergeInput } from "../bag/plan-merges.ts";
import type { Address } from "../chains/types.ts";
import type { GhostClientData } from "../client/create-ghost-client.ts";
import { MergedNoteNotFoundError } from "../errors/merged-note-not-found-error.ts";
import { PROOF_POLL_MS } from "../services/proof-watch.ts";
import { bagSendMemos } from "./payment-memo.ts";
import { submitReadySend } from "./submit-ready-send.ts";
import type { LandedSend, SubmitReadySendError, WatchOptions } from "./submit-ready-send.ts";

export type PlanStep = {
  readonly step: number;
  readonly steps: number;
  readonly action: "merge" | "send" | "unshield";
};

export type MergeReceipt = LandedSend;

export type RunMergesParameters = WatchOptions & {
  readonly bag: Bag;
  readonly state: BagState;
  readonly token: Address;
  readonly asset: number;
  readonly merges: ReadonlyArray<Merge>;
  readonly onStep: (step: PlanStep) => void;
  readonly steps: number;
};

export type MergedNotes = {
  readonly notes: ReadonlyArray<BagNote>;
  readonly receipts: ReadonlyArray<MergeReceipt>;
  readonly state: BagState;
};

export type RunMergesError =
  | MergedNoteNotFoundError
  | PrepareSendErrorType
  | ScanBagErrorType
  | SubmitReadySendError;

type FoundNote = { readonly note: BagNote; readonly state: BagState };

const TRANSIENT_READ_ERRORS: ReadonlySet<string> = new Set([
  "IndexerUnavailableError",
  "RpcRequestError",
]);

export const readAgainUntil = async <T, E extends { readonly _tag: string }>(
  client: GhostClientData,
  deadline: number,
  read: () => Promise<Result<T, E>>,
): Promise<Result<T, E>> => {
  for (;;) {
    const result = await read();
    if (
      result.isOk() ||
      !TRANSIENT_READ_ERRORS.has(result.error._tag) ||
      client.now() >= deadline
    ) {
      return result;
    }
    await client.sleep(PROOF_POLL_MS);
  }
};

export const resolveInput = (merged: ReadonlyArray<BagNote>, input: MergeInput): BagNote => {
  if (input.source === "note") {
    return input.note;
  }
  return merged[input.merge] ?? panic(`Merge ${input.merge} has not landed yet.`);
};

const isOutput =
  (output: NewNote) =>
  (note: BagNote): boolean =>
    !note.spent && note.value === output.value && note.blinding === output.blinding;

const waitForNote = async (
  client: GhostClientData,
  parameters: { readonly bag: Bag; readonly state: BagState; readonly output: NewNote },
  landed: LandedSend,
  timeoutMs: number,
): Promise<Result<FoundNote, MergedNoteNotFoundError | ScanBagErrorType>> => {
  const deadline = client.now() + timeoutMs;
  for (;;) {
    const scanned = await readAgainUntil(client, deadline, () =>
      scanBagResult(client, { bag: parameters.bag, state: parameters.state }),
    );
    if (scanned.isErr()) {
      return Result.err(scanned.error);
    }
    const note = scanned.value.notes.find(isOutput(parameters.output));
    if (note !== undefined) {
      return Result.ok({ note, state: scanned.value });
    }
    if (client.now() >= deadline) {
      return Result.err(
        new MergedNoteNotFoundError({
          transactionHash: landed.transactionHash,
          timeoutMs,
          message: `The Merge landed in ${landed.transactionHash}, but the indexer did not give its note after ${timeoutMs} ms. Scan the Bag later and prepare the action again.`,
        }),
      );
    }
    await client.sleep(PROOF_POLL_MS);
  }
};

const runMerge = async (
  client: GhostClientData,
  parameters: RunMergesParameters,
  done: MergedNotes,
  merge: Merge,
): Promise<Result<MergedNotes, RunMergesError>> =>
  Result.gen(async function* () {
    const { bag } = parameters;
    const plan = yield* Result.await(
      readAgainUntil(client, client.now() + parameters.timeoutMs, () =>
        prepareFixedSend(client, bagSendMemos, {
          bag,
          state: done.state,
          to: bag.ghostAddress,
          token: parameters.token,
          asset: parameters.asset,
          amount: merge.value,
          fee: merge.fee,
          notes: merge.inputs.map((input) => resolveInput(done.notes, input)),
        }),
      ),
    );
    const landed = yield* Result.await(submitReadySend(client, plan, parameters));
    const found = yield* Result.await(
      waitForNote(
        client,
        { bag, state: plan.state, output: plan.outputs[0] },
        landed,
        parameters.timeoutMs,
      ),
    );
    return Result.ok({
      notes: [...done.notes, found.note],
      receipts: [...done.receipts, landed],
      state: found.state,
    });
  });

export const runMerges = async (
  client: GhostClientData,
  parameters: RunMergesParameters,
): Promise<Result<MergedNotes, RunMergesError>> => {
  let done: MergedNotes = { notes: [], receipts: [], state: parameters.state };
  for (const [step, merge] of parameters.merges.entries()) {
    parameters.onStep({ step, steps: parameters.steps, action: "merge" });
    const next = await runMerge(client, parameters, done, merge);
    if (next.isErr()) {
      return next;
    }
    done = next.value;
  }
  return Result.ok(done);
};
