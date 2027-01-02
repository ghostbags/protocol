import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { resultDigest } from "@ghostbags/crypto";
import { initSync } from "@orbinum/crypto";
import { Result, TaggedError } from "better-result";
import type { Address, Hex } from "viem";
import { committeeReport } from "../committee-check.ts";
import { decodePoolCall, signedResultFields } from "../pool-call.ts";
import { decodePoolLogs } from "../pool-logs.ts";
import { recomputeNotes } from "../recompute-notes.ts";
import { committeeReportLines, notesReportLines, proofReportLines } from "../report-text.ts";
import { proofAgreesWithChain, reverifyProof } from "../reverify-proof.ts";
import type { ReverifyChain } from "./chain.ts";
import { readProof } from "./proof-source.ts";
import type { ProofSource } from "./proof-source.ts";

export class CryptoLibraryLoadError extends TaggedError("CryptoLibraryLoadError")<{
  message: string;
  cause: unknown;
}> {}

export type CommandOutcome = {
  readonly lines: ReadonlyArray<string>;
  readonly agreesWithChain: boolean;
};

const WASM_MODULE = "@orbinum/crypto/orbinum_crypto_bg.wasm";

export const loadCryptoLibrary = (): Promise<Result<void, CryptoLibraryLoadError>> =>
  Result.tryPromise({
    try: async () => {
      initSync({ module: await readFile(createRequire(import.meta.url).resolve(WASM_MODULE)) });
    },
    catch: (cause) =>
      new CryptoLibraryLoadError({ message: `Cannot load the ${WASM_MODULE} module.`, cause }),
  });

const header = (
  title: string,
  hash: Hex,
  pool: Address,
  chainId: bigint,
): ReadonlyArray<string> => [`${title} of transaction ${hash}`, `chain ${chainId}, Pool ${pool}`];

export const proofCommand = (chain: ReverifyChain, hash: Hex, source: ProofSource) =>
  Result.gen(async function* () {
    yield* Result.await(loadCryptoLibrary());
    const transaction = yield* Result.await(chain.resultTransaction(hash));
    const call = yield* decodePoolCall(transaction.input);
    const proof = yield* Result.await(readProof(source, call.result.proofHash));
    const report = yield* reverifyProof({
      chain: { chainId: transaction.chainId, pool: transaction.pool },
      call,
      proof,
    });
    return Result.ok<CommandOutcome>({
      lines: [
        ...header("Re-verify the proof", hash, transaction.pool, transaction.chainId),
        ...proofReportLines(report, transaction.landed),
      ],
      agreesWithChain: proofAgreesWithChain(report, transaction.landed),
    });
  });

export const signaturesCommand = (chain: ReverifyChain, hash: Hex) =>
  Result.gen(async function* () {
    const transaction = yield* Result.await(chain.resultTransaction(hash));
    const call = yield* decodePoolCall(transaction.input);
    const digest = yield* resultDigest(
      signedResultFields({ chainId: transaction.chainId, pool: transaction.pool }, call),
    );
    const observed = yield* Result.await(chain.committeeObservations(transaction, call, digest));
    const report = committeeReport({
      digest,
      poolDigest: observed.poolDigest,
      signatures: observed.signatures,
      committeeVerifierAccepts: observed.committeeVerifierAccepts,
      landed: transaction.landed,
    });
    return Result.ok<CommandOutcome>({
      lines: [
        ...header(
          `Check the Committee signatures (${call.kind})`,
          hash,
          transaction.pool,
          transaction.chainId,
        ),
        `CommitteeVerifier ${observed.committeeVerifier} at block ${transaction.blockNumber}`,
        ...committeeReportLines(report),
      ],
      agreesWithChain: report.agreesWithChain,
    });
  });

export type RootsParameters = {
  readonly pool: Address;
  readonly fromBlock: bigint;
  readonly toBlock: bigint | undefined;
  readonly logRange: bigint;
};

export const rootsCommand = (chain: ReverifyChain, parameters: RootsParameters) =>
  Result.gen(async function* () {
    yield* Result.await(loadCryptoLibrary());
    const history = yield* Result.await(chain.poolHistory(parameters));
    const report = yield* recomputeNotes({
      logs: decodePoolLogs(history.logs),
      currentRoot: history.currentRoot,
    });
    return Result.ok<CommandOutcome>({
      lines: [
        `Recompute the notes and roots of Pool ${parameters.pool}`,
        `chain ${history.chainId}, blocks ${parameters.fromBlock} to ${history.toBlock}`,
        ...notesReportLines(report),
      ],
      agreesWithChain: report.valid,
    });
  });
