import { proveTransfer } from "@ghostbags/crypto";
import type { TransferProof } from "@ghostbags/crypto";
import { Result } from "better-result";
import type { CryptoLoadError } from "../errors/crypto-load-error.ts";
import { ProverWorkerError } from "../errors/prover-worker-error.ts";
import { isProveTransferRequest, ProveTransferResultCodec } from "../prover/prover-messages.ts";
import type { ProveTransferRequest, WorkerProveError } from "../prover/prover-messages.ts";
import { loadCryptoResult } from "./load-crypto.ts";

export type ProverScope = Readonly<Pick<MessagePort, "addEventListener">> & {
  readonly start?: () => void;
};

const badRequest = (): ProverWorkerError =>
  new ProverWorkerError({
    message:
      "The prover worker got a message that is not a transfer proof request of this SDK version.",
  });

const transferList = (result: Result<TransferProof, WorkerProveError>): Array<Transferable> =>
  result.isOk() ? [result.value.proof.buffer] : [];

export const serveProver = (scope: ProverScope): void => {
  let loading: Promise<Result<void, CryptoLoadError>> | undefined;

  const load = async (
    wasm: ProveTransferRequest["wasm"],
  ): Promise<Result<void, CryptoLoadError>> => {
    loading ??= loadCryptoResult(wasm === undefined ? {} : { wasm });
    const loaded = await loading;
    if (loaded.isErr()) {
      loading = undefined;
    }
    return loaded;
  };

  const prove = async (request: unknown): Promise<Result<TransferProof, WorkerProveError>> => {
    if (!isProveTransferRequest(request)) {
      return Result.err(badRequest());
    }
    const loaded = await load(request.wasm);
    return loaded.andThen(() => proveTransfer(request.witness, request.entropy));
  };

  scope.addEventListener("message", (event) => {
    const [port] = event.ports;
    if (port === undefined) {
      return;
    }
    void prove(event.data).then((result) =>
      port.postMessage(ProveTransferResultCodec.serializeUnsafe(result), transferList(result)),
    );
  });
  scope.start?.();
};
