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
import { VerifierUnavailableError } from "../errors/verifier-unavailable-error.ts";
import { blockRanges, readInRanges } from "../pool/block-ranges.ts";
import type { BlockRange } from "../pool/block-ranges.ts";
import { getFromService } from "../services/get-from-service.ts";
import type { ServiceResponse } from "../services/get-from-service.ts";
import { postToService } from "../services/post-to-service.ts";
import { verifiersOf } from "../services/verifiers-of.ts";
import { delay } from "../shell/defaults.ts";
import { throwOnError } from "../shell/throw-on-error.ts";
import type { ServiceTransport } from "../transports/types.ts";
import type { UnshieldPlan } from "./prepare-unshield.ts";

export type UnshieldStatus = "proving" | "verifying" | "signed" | "landed";

export type SubmitUnshieldParameters = UnshieldPlan & {
  readonly onStatus?: (status: UnshieldStatus) => void;
  readonly pollMs?: number;
  readonly timeoutMs?: number;
};

export type SubmitUnshieldReturnType = {
  readonly proofHash: Hex;
  readonly transactionHash: Hex;
  readonly blockNumber: bigint;
  readonly recipient: Address;
  readonly amount: bigint;
  readonly netAmount: bigint;
};

export type SubmitUnshieldErrorType =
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

const DEFAULT_POLL_MS = 1000;
const DEFAULT_TIMEOUT_MS = 180_000;
const HTTP_OK = 200;
const HTTP_ACCEPTED = 202;

const prove = (
  client: GhostClientData,
  parameters: SubmitUnshieldParameters,
): Result<UnshieldProof, SubmitUnshieldErrorType> => {
  if (client.prover.type !== "local") {
    return Result.err(
      new ProverWorkerError({
        message:
          "The prover worker makes private send proofs only. Use localProver() in the client to unshield.",
      }),
    );
  }
  const plan = parameters;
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

const checkChange = (plan: UnshieldPlan, proved: UnshieldProof): UnshieldProof =>
  (proved.statement.changeCommitment ?? undefined) === plan.change?.commitment
    ? proved
    : panic("The unshield proof has another change note than the plan.");

const requestBody = (plan: UnshieldPlan, proved: UnshieldProof): string =>
  JSON.stringify({
    proof: bytesToHex(proved.proof),
    statement: proved.statement,
    token: plan.token,
    appId: plan.appId.toString(),
    maxAppFeeBps: plan.maxAppFeeBps,
    changeMemo: plan.change?.memo ?? "0x",
  });

const textField = (body: unknown, name: string): string | undefined => {
  if (typeof body !== "object" || body === null) {
    return undefined;
  }
  const value: unknown = Object.entries(body).find(([key]) => key === name)?.[1];
  return typeof value === "string" ? value : undefined;
};

const unavailable = (cause: unknown): VerifierUnavailableError =>
  new VerifierUnavailableError({
    message: "No Verifier node took the unshield. Try again later or use other Verifier nodes.",
    cause,
  });

type NodeStatus = "checking" | "signed" | "landed";

const statusOf = (response: ServiceResponse): Result<NodeStatus, UnshieldRejectedError> => {
  const status = textField(response.body, "status");
  if (
    (response.status === HTTP_OK || response.status === HTTP_ACCEPTED) &&
    (status === "checking" || status === "signed" || status === "landed")
  ) {
    return Result.ok(status);
  }
  const reason = textField(response.body, "error") ?? `HTTP${response.status}`;
  const detail = textField(response.body, "message") ?? "The Verifier node gave no reason.";
  return Result.err(
    new UnshieldRejectedError({
      reason,
      message: `The Verifier nodes refused the unshield (${reason}): ${detail}`,
    }),
  );
};

const postProof = async (
  verifiers: ServiceTransport,
  body: string,
): Promise<Result<NodeStatus, VerifierUnavailableError | UnshieldRejectedError>> =>
  (await postToService(verifiers, "/verify", body)).mapError(unavailable).andThen(statusOf);

const waitForLanded = async (
  client: GhostClientData,
  verifiers: ServiceTransport,
  proofHash: Hex,
  parameters: SubmitUnshieldParameters,
  first: NodeStatus,
): Promise<Result<void, UnshieldRejectedError | UnshieldNotLandedError>> => {
  const deadline = client.now() + (parameters.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  let status = first;
  let signedSeen = false;
  while (status !== "landed") {
    if (status === "signed" && !signedSeen) {
      signedSeen = true;
      parameters.onStatus?.("signed");
    }
    if (client.now() >= deadline) {
      return Result.err(
        new UnshieldNotLandedError({
          proofHash,
          message: `The unshield ${proofHash} did not land in time. Its status was ${status}. Read its status again later.`,
        }),
      );
    }
    await delay(parameters.pollMs ?? DEFAULT_POLL_MS);
    const read = await getFromService(verifiers, `/status/${proofHash}`);
    const next = read.isOk() ? statusOf(read.value) : Result.ok(status);
    if (next.isErr()) {
      return Result.err(next.error);
    }
    status = next.value;
  }
  return Result.ok();
};

type Landed = { readonly transactionHash: Hex; readonly blockNumber: bigint };

const findUnshielded = async (
  client: GhostClientData,
  plan: UnshieldPlan,
  nullifier: string,
  fromBlock: bigint,
): Promise<Result<ReadonlyArray<Landed>, ChainError>> =>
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
      return readInRanges(readRange, blockRanges(fromBlock, latest));
    },
    catch: toChainError,
  });

const landedTransaction = (
  found: ReadonlyArray<Landed>,
  proofHash: Hex,
): Result<Landed, UnshieldNotLandedError> => {
  const [first] = found;
  return first === undefined
    ? Result.err(
        new UnshieldNotLandedError({
          proofHash,
          message: `The Verifier nodes say that the unshield ${proofHash} landed, but the Pool has no Unshielded log for its note yet. Read the Pool logs again later.`,
        }),
      )
    : Result.ok(first);
};

const headBlock = (client: GhostClientData): Promise<Result<bigint, ChainError>> =>
  Result.tryPromise({ try: () => toPublicClient(client).getBlockNumber(), catch: toChainError });

const submit = async (
  client: GhostClientData,
  parameters: SubmitUnshieldParameters,
): Promise<Result<SubmitUnshieldReturnType, SubmitUnshieldErrorType>> =>
  Result.gen(async function* () {
    const plan = parameters;
    const verifiers = yield* verifiersOf(client);
    parameters.onStatus?.("proving");
    const proved = checkChange(plan, yield* prove(client, parameters));
    const fromBlock = yield* Result.await(headBlock(client));
    parameters.onStatus?.("verifying");
    const first = yield* Result.await(postProof(verifiers, requestBody(plan, proved)));
    yield* Result.await(waitForLanded(client, verifiers, proved.proofHash, parameters, first));
    const found = yield* Result.await(
      findUnshielded(client, plan, proved.statement.nullifier, fromBlock),
    );
    const landed = yield* landedTransaction(found, proved.proofHash);
    parameters.onStatus?.("landed");
    return Result.ok({
      proofHash: proved.proofHash,
      transactionHash: landed.transactionHash,
      blockNumber: landed.blockNumber,
      recipient: plan.recipient,
      amount: plan.amount,
      netAmount: plan.netAmount,
    });
  });

export const submitUnshield: (
  client: GhostClientData,
  parameters: SubmitUnshieldParameters,
) => Promise<SubmitUnshieldReturnType> = throwOnError(submit);
