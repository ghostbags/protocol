import { PROVER_ENTROPY_BYTES, proveUnshieldWitness, unshieldWitness } from "@ghostbags/crypto";
import type {
  CryptoNotLoadedError,
  InvalidUnshieldError,
  NoteTooSmallError,
  UnshieldProof,
  UnshieldProveError,
} from "@ghostbags/crypto";
import { panic, Result } from "better-result";
import { bytesToHex, hexToBytes, keccak256 } from "viem";
import type { Hex } from "viem";
import type { Address } from "../chains/types.ts";
import type { GhostClientData } from "../client/create-ghost-client.ts";
import { toPublicClient } from "../client/viem-clients.ts";
import { ghostPoolAbi } from "../contracts/ghost-pool-abi.ts";
import { ProverWorkerError } from "../errors/prover-worker-error.ts";
import type { ServiceNotConfiguredError } from "../errors/service-not-configured-error.ts";
import { toChainError } from "../errors/to-chain-error.ts";
import type { ChainError } from "../errors/to-chain-error.ts";
import { UnshieldNotLandedError } from "../errors/unshield-not-landed-error.ts";
import { UnshieldRejectedError } from "../errors/unshield-rejected-error.ts";
import type { VerifierUnavailableError } from "../errors/verifier-unavailable-error.ts";
import { blockRanges, readInRanges } from "../pool/block-ranges.ts";
import type { BlockRange } from "../pool/block-ranges.ts";
import { latestBlock } from "../pool/committed-notes.ts";
import {
  DEFAULT_PROOF_TIMEOUT_MS,
  postUntilTaken,
  waitForLanded,
  waitUntilFound,
} from "../services/proof-watch.ts";
import type { ProofStatus, ProofWatch, WatchErrors } from "../services/proof-watch.ts";
import { verifiersOf } from "../services/verifiers-of.ts";
import { throwOnError } from "../shell/throw-on-error.ts";
import type { NotePathError } from "../pool/note-path.ts";
import { readAgainUntil, runMerges } from "../send/run-merges.ts";
import type { MergeReceipt, PlanStep, RunMergesError } from "../send/run-merges.ts";
import type { WatchOptions } from "../send/submit-ready-send.ts";
import { completeUnshield } from "./prepare-unshield.ts";
import type { ReadyUnshieldPlan, UnshieldPlan } from "./prepare-unshield.ts";

export type UnshieldStatus = ProofStatus;

export type SubmitUnshieldParameters = UnshieldPlan & {
  readonly onStatus?: (status: UnshieldStatus) => void;
  readonly onStep?: (step: PlanStep) => void;
  readonly timeoutMs?: number;
};

export type SubmitUnshieldReturnType = {
  readonly proofHash: Hex;
  readonly nonce: bigint;
  readonly transactionHash: Hex;
  readonly blockNumber: bigint;
  readonly recipient: Address;
  readonly amount: bigint;
  readonly netAmount: bigint;
  readonly merges: ReadonlyArray<MergeReceipt>;
};

type LandedUnshield = Omit<SubmitUnshieldReturnType, "merges">;

export type SubmitUnshieldErrorType =
  | NotePathError
  | RunMergesError
  | ChainError
  | CryptoNotLoadedError
  | InvalidUnshieldError
  | NoteTooSmallError
  | ProverWorkerError
  | ServiceNotConfiguredError
  | UnshieldNotLandedError
  | UnshieldProveError
  | UnshieldRejectedError
  | VerifierUnavailableError;

const prove = (
  client: GhostClientData,
  plan: ReadyUnshieldPlan,
): Result<UnshieldProof, SubmitUnshieldErrorType> => {
  if (client.prover.type !== "local") {
    return Result.err(
      new ProverWorkerError({
        message:
          "The prover worker makes private send proofs only. Use localProver() in the client to unshield.",
      }),
    );
  }
  const { bag } = plan;
  return unshieldWitness({
    chainId: BigInt(plan.chainId),
    pool: plan.pool,
    appId: BigInt(plan.appId),
    maxAppFeeBps: plan.maxAppFeeBps,
    token: plan.token,
    changeMemo: hexToBytes(plan.change?.memo ?? "0x"),
    spendingKey: bag.spendingKey,
    note: { value: plan.note.value, blinding: plan.note.blinding, path: plan.path },
    asset: plan.asset,
    amount: plan.amount,
    fee: plan.networkFee,
    recipient: plan.recipient,
    change:
      plan.change === undefined ? undefined : { owner: bag.owner, blinding: plan.change.blinding },
    randomBytes: client.randomBytes,
  }).andThen((witness) =>
    proveUnshieldWitness(witness, Uint8Array.from(client.randomBytes(PROVER_ENTROPY_BYTES))),
  );
};

const checkChange = (plan: ReadyUnshieldPlan, proved: UnshieldProof): UnshieldProof =>
  (proved.statement.changeCommitment ?? undefined) === plan.change?.commitment
    ? proved
    : panic("The unshield proof has another change note than the plan.");

const requestBody = (plan: ReadyUnshieldPlan, proved: UnshieldProof): string =>
  JSON.stringify({
    proof: bytesToHex(proved.proof),
    statement: proved.statement,
    token: plan.token,
    appId: plan.appId.toString(),
    maxAppFeeBps: plan.maxAppFeeBps,
    changeMemo: plan.change?.memo ?? "0x",
  });

const unshieldErrors = (
  proofHash: Hex,
  timeoutMs: number,
): WatchErrors<UnshieldRejectedError, UnshieldNotLandedError> => ({
  rejected: (refusal) =>
    new UnshieldRejectedError({
      proofHash,
      code: refusal.code,
      message: `The verifier nodes refused the unshield (${refusal.code}: ${refusal.message}). The note is not spent. Scan the Bag and prepare the unshield again.`,
    }),
  notLanded: (status) =>
    new UnshieldNotLandedError({
      proofHash,
      status,
      timeoutMs,
      message: `The unshield was not in a block after ${timeoutMs} ms (last status: ${status}). A signed result can still land later, so scan the Bag before you spend this note again.`,
    }),
});

type Landed = { readonly transactionHash: Hex; readonly blockNumber: bigint };

const findUnshielded = async (
  client: GhostClientData,
  plan: ReadyUnshieldPlan,
  nullifier: string,
  fromBlock: bigint,
): Promise<Result<Landed | undefined, ChainError>> =>
  Result.tryPromise({
    try: async () => {
      const reader = toPublicClient(client);
      const latest = await reader.getBlockNumber();
      const readRange = async (range: BlockRange): Promise<ReadonlyArray<Landed>> =>
        (
          await reader.getContractEvents({
            address: plan.pool,
            abi: ghostPoolAbi,
            eventName: "Unshielded",
            args: { nullifierHash: keccak256(`0x${nullifier}`) },
            ...range,
          })
        ).flatMap((log) =>
          log.transactionHash === null || log.blockNumber === null
            ? []
            : [{ transactionHash: log.transactionHash, blockNumber: log.blockNumber }],
        );
      const found = await readInRanges(readRange, blockRanges(fromBlock, latest));
      return found.at(0);
    },
    catch: toChainError,
  });

const nothing = (): void => undefined;

const submitReady = async (
  client: GhostClientData,
  plan: ReadyUnshieldPlan,
  { onStatus, timeoutMs }: WatchOptions,
): Promise<Result<LandedUnshield, SubmitUnshieldErrorType>> =>
  Result.gen(async function* () {
    const verifiers = yield* verifiersOf(client);
    onStatus({ status: "proving" });
    const proved = checkChange(plan, yield* prove(client, plan));
    const fromBlock = yield* Result.await(latestBlock(client));
    const errors = unshieldErrors(proved.proofHash, timeoutMs);
    const watch: ProofWatch = {
      client,
      verifiers,
      proofHash: proved.proofHash,
      body: requestBody(plan, proved),
      deadline: client.now() + timeoutMs,
      onStatus,
    };
    const first = yield* Result.await(postUntilTaken(watch));
    const nonce = yield* Result.await(waitForLanded(watch, first, errors));
    const landed = yield* Result.await(
      waitUntilFound(
        watch,
        () => findUnshielded(client, plan, proved.statement.nullifier, fromBlock),
        errors.notLanded,
      ),
    );
    return Result.ok({
      proofHash: proved.proofHash,
      nonce,
      transactionHash: landed.transactionHash,
      blockNumber: landed.blockNumber,
      recipient: plan.recipient,
      amount: plan.amount,
      netAmount: plan.netAmount,
    });
  });

const submit = async (
  client: GhostClientData,
  parameters: SubmitUnshieldParameters,
): Promise<Result<SubmitUnshieldReturnType, SubmitUnshieldErrorType>> =>
  Result.gen(async function* () {
    const watch = {
      onStatus: parameters.onStatus ?? nothing,
      timeoutMs: parameters.timeoutMs ?? DEFAULT_PROOF_TIMEOUT_MS,
    };
    const onStep = parameters.onStep ?? nothing;
    const steps = parameters.merges.length + 1;
    if (parameters.status === "ready") {
      onStep({ step: 0, steps, action: "unshield" });
      const landed = yield* Result.await(submitReady(client, parameters, watch));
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
    const note = merged.notes.at(-1) ?? panic("A merge-first plan has at least 1 merge.");
    const ready = yield* Result.await(
      readAgainUntil(client, client.now() + watch.timeoutMs, () =>
        completeUnshield(client, parameters, note),
      ),
    );
    onStep({ step: steps - 1, steps, action: "unshield" });
    const landed = yield* Result.await(submitReady(client, ready, watch));
    return Result.ok({ ...landed, merges: merged.receipts });
  });

export const submitUnshield: (
  client: GhostClientData,
  parameters: SubmitUnshieldParameters,
) => Promise<SubmitUnshieldReturnType> = throwOnError(submit);
