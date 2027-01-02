import { CryptoNotLoadedError, isTransferStatement, TransferProveError } from "@ghostbags/crypto";
import type { TransferProof, TransferWitness } from "@ghostbags/crypto";
import { Result } from "better-result";
import type { StandardSchemaResult } from "better-result";
import { CryptoLoadError } from "../errors/crypto-load-error.ts";
import { ProverWorkerError } from "../errors/prover-worker-error.ts";

export const PROVE_TRANSFER_REQUEST = "ghostbags/prove-transfer/1";

export type ProveTransferRequest = {
  readonly type: typeof PROVE_TRANSFER_REQUEST;
  readonly witness: TransferWitness;
  readonly entropy: Uint8Array;
  readonly wasm?: Uint8Array | string;
};

export type WorkerProveError =
  | CryptoLoadError
  | CryptoNotLoadedError
  | ProverWorkerError
  | TransferProveError;

export type WireProveError = {
  readonly _tag: WorkerProveError["_tag"];
  readonly message: string;
};

const isUint8Array = (value: unknown): value is Uint8Array =>
  ArrayBuffer.isView(value) && Object.prototype.toString.call(value) === "[object Uint8Array]";

const isWitness = (value: unknown): value is TransferWitness =>
  typeof value === "object" &&
  value !== null &&
  "inputs" in value &&
  Array.isArray(value.inputs) &&
  "outputs" in value &&
  Array.isArray(value.outputs) &&
  "asset" in value &&
  typeof value.asset === "number" &&
  "fee" in value &&
  typeof value.fee === "string" &&
  "memoHash" in value &&
  typeof value.memoHash === "string";

export const isProveTransferRequest = (value: unknown): value is ProveTransferRequest =>
  typeof value === "object" &&
  value !== null &&
  "type" in value &&
  value.type === PROVE_TRANSFER_REQUEST &&
  "witness" in value &&
  isWitness(value.witness) &&
  "entropy" in value &&
  isUint8Array(value.entropy) &&
  (!("wasm" in value) ||
    value.wasm === undefined ||
    isUint8Array(value.wasm) ||
    typeof value.wasm === "string");

const isTransferProof = (value: unknown): value is TransferProof =>
  typeof value === "object" &&
  value !== null &&
  "proof" in value &&
  isUint8Array(value.proof) &&
  "proofHash" in value &&
  typeof value.proofHash === "string" &&
  /^0x[0-9a-f]{64}$/.test(value.proofHash) &&
  "statement" in value &&
  isTransferStatement(value.statement);

type SyncSchema<Input, Output> = {
  readonly "~standard": {
    readonly version: 1;
    readonly vendor: string;
    readonly validate: (value: unknown) => StandardSchemaResult<Output>;
    readonly types?: { readonly input: Input; readonly output: Output };
  };
};

const schema = <Input, Output>(
  parse: (value: unknown) => Output | undefined,
  expected: string,
): SyncSchema<Input, Output> => ({
  "~standard": {
    version: 1,
    vendor: "ghostbags",
    validate: (value) => {
      const parsed = parse(value);
      return parsed === undefined
        ? { issues: [{ message: `The prover message is not ${expected}.` }] }
        : { value: parsed };
    },
  },
});

const WIRE_TAGS: ReadonlyArray<WireProveError["_tag"]> = [
  "CryptoLoadError",
  "CryptoNotLoadedError",
  "ProverWorkerError",
  "TransferProveError",
];

const toWire = (value: unknown): WireProveError | undefined => {
  if (typeof value !== "object" || value === null || !("_tag" in value)) {
    return undefined;
  }
  const tag = WIRE_TAGS.find((known) => known === value._tag);
  const message = "message" in value && typeof value.message === "string" ? value.message : "";
  return tag === undefined ? undefined : { _tag: tag, message };
};

const fromWire = (value: unknown): WorkerProveError | undefined => {
  if (typeof value !== "object" || value === null || !("_tag" in value)) {
    return undefined;
  }
  const message = "message" in value && typeof value.message === "string" ? value.message : "";
  switch (value._tag) {
    case "CryptoLoadError":
      return new CryptoLoadError({ message, cause: undefined });
    case "CryptoNotLoadedError":
      return new CryptoNotLoadedError({ message, cause: undefined });
    case "ProverWorkerError":
      return new ProverWorkerError({ message });
    case "TransferProveError":
      return new TransferProveError({ message, cause: undefined });
    default:
      return undefined;
  }
};

export const ProveTransferResultCodec = Result.codec({
  serialize: {
    ok: schema<TransferProof, TransferProof>(
      (value) => (isTransferProof(value) ? value : undefined),
      "a transfer proof",
    ),
    err: schema<WorkerProveError, WireProveError>((value) => {
      const error = fromWire(value);
      return error === undefined ? undefined : toWire(error);
    }, "a prover error"),
  },
  deserialize: {
    ok: schema<unknown, TransferProof>(
      (value) => (isTransferProof(value) ? value : undefined),
      "a transfer proof",
    ),
    err: schema<unknown, WorkerProveError>(fromWire, "a prover error"),
  },
});
