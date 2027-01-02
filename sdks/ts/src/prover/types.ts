export type ProverWorker = Readonly<Pick<Worker, "postMessage">>;

export type LocalProver = {
  readonly type: "local";
};

export type WorkerProver = {
  readonly type: "worker";
  readonly worker: ProverWorker;
  readonly wasm?: Uint8Array | string;
  readonly timeoutMs: number;
};

export type Prover = LocalProver | WorkerProver;
