import type { TransferProof, TransferWitness } from "@ghostbags/crypto";
import { Result } from "better-result";
import { ProverTimeoutError } from "../errors/prover-timeout-error.ts";
import { ProverWorkerError } from "../errors/prover-worker-error.ts";
import { PROVE_TRANSFER_REQUEST, ProveTransferResultCodec } from "../prover/prover-messages.ts";
import type { ProveTransferRequest } from "../prover/prover-messages.ts";
import type { RunProverError } from "../prover/run-prover.ts";
import type { WorkerProver } from "../prover/types.ts";

const badReply = (cause?: unknown): ProverWorkerError =>
  new ProverWorkerError({
    message:
      "The prover worker gave a reply that is not a transfer proof. Check that the worker runs @ghostbags/sdk/prover-worker of the same SDK version.",
    cause,
  });

const requestOf = (
  prover: WorkerProver,
  witness: TransferWitness,
  entropy: Uint8Array,
): ProveTransferRequest =>
  prover.wasm === undefined
    ? { type: PROVE_TRANSFER_REQUEST, witness, entropy }
    : { type: PROVE_TRANSFER_REQUEST, witness, entropy, wasm: prover.wasm };

type Reply = { readonly data: unknown } | { readonly failed: true } | { readonly timedOut: true };

const replyChannel = (
  timeoutMs: number,
): { readonly channel: MessageChannel; readonly reply: Promise<Reply> } => {
  const channel = new MessageChannel();
  const reply = new Promise<Reply>((resolve) => {
    const timer = setTimeout(() => resolve({ timedOut: true }), timeoutMs);
    const settle = (value: Reply): void => {
      clearTimeout(timer);
      resolve(value);
    };
    channel.port1.addEventListener("message", (event) => settle({ data: event.data }), {
      once: true,
    });
    channel.port1.addEventListener("messageerror", () => settle({ failed: true }), {
      once: true,
    });
    channel.port1.start();
  });
  return { channel, reply };
};

const timedOut = (timeoutMs: number): ProverTimeoutError =>
  new ProverTimeoutError({
    timeoutMs,
    message: `The prover worker did not reply in ${timeoutMs} ms. The worker may have stopped; start a new worker and prove again.`,
  });

const decodeReply = (reply: Reply, timeoutMs: number): Result<TransferProof, RunProverError> => {
  if ("timedOut" in reply) {
    return Result.err(timedOut(timeoutMs));
  }
  return "data" in reply
    ? ProveTransferResultCodec.deserialize(reply.data).mapError((error) =>
        error._tag === "ResultDeserializationError" ? badReply(error) : error,
      )
    : Result.err(badReply());
};

export const proveInWorker = async (
  prover: WorkerProver,
  witness: TransferWitness,
  entropy: Uint8Array,
): Promise<Result<TransferProof, RunProverError>> => {
  const { channel, reply } = replyChannel(prover.timeoutMs);
  const sent = Result.try({
    try: () => prover.worker.postMessage(requestOf(prover, witness, entropy), [channel.port2]),
    catch: (cause) =>
      new ProverWorkerError({
        message: "The transfer witness cannot be sent to the prover worker.",
        cause,
      }),
  });
  if (sent.isErr()) {
    channel.port1.close();
    return sent;
  }
  const decoded = decodeReply(await reply, prover.timeoutMs);
  channel.port1.close();
  return decoded;
};
