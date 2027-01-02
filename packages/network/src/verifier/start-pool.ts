import { Result } from "better-result";
import { emptyNoteIndex } from "../indexer/notes.ts";
import type { ChainReadError, ReadFailure } from "../indexer/log-follower.ts";
import { followLogs } from "../indexer/log-follower.ts";
import { CryptoLibraryLoadError, loadCryptoLibrary } from "../shared/crypto-library.ts";
import type { Env, EnvError } from "../shared/env.ts";
import { loadVerifierConfig } from "./config.ts";
import type { VerifierConfig } from "./config.ts";
import { poolChain, poolTransactChain } from "./pool-chain.ts";
import type { VerifierPoolConfig } from "./pool-config.ts";
import { loadVerifierPoolConfig } from "./pool-config.ts";
import { poolResultServices, sleep } from "./pool-services.ts";
import { addPoolLogs, emptyPoolView } from "./pool-view.ts";
import type { PoolView } from "./pool-view.ts";
import type { CommitOutcome, ShieldCommitter } from "./shield-committer.ts";
import { startShieldCommitter } from "./shield-committer.ts";
import { startVerifier } from "./start.ts";
import type { RunningVerifier, VerifierStartError } from "./start.ts";
import type { TransactDeps, VerifyProof } from "./transact.ts";
import { libraryVerifyProof } from "./transact.ts";
import { loadVerifyConfig } from "./verify-config.ts";

export type PoolVerifierStartError =
  | VerifierStartError
  | EnvError
  | CryptoLibraryLoadError
  | ChainReadError;

export type RunningPoolVerifier = RunningVerifier & {
  readonly poolView: () => PoolView | undefined;
  readonly poolBlock: () => bigint | undefined;
};

export type PoolVerifierDeps = {
  readonly onCommit: (outcome: CommitOutcome) => void;
  readonly onReadError: (error: ReadFailure) => void;
  readonly verifyProof?: VerifyProof;
};

export const SNAPSHOT_RETRIES = 20;
export const SNAPSHOT_RETRY_MS = 500;

const describeCommit = (outcome: CommitOutcome): string => {
  const ids = outcome.shieldIds.join(", ");
  switch (outcome.status) {
    case "committed":
      return `verifier: committed shields ${ids} with nonce ${outcome.nonce}`;
    case "failed":
      return `verifier: did not commit shields ${ids} (${outcome.reason})`;
    default: {
      const unreachable: never = outcome;
      return unreachable;
    }
  }
};

export const LOG_POOL_EVENTS: PoolVerifierDeps = {
  onCommit: (outcome) => {
    console.info(describeCommit(outcome));
  },
  onReadError: (error) => {
    console.error(`verifier: ${error.message} It tries again.`);
  },
};

const emptyView = (): Result<PoolView, CryptoLibraryLoadError> =>
  emptyNoteIndex()
    .map(emptyPoolView)
    .mapError(
      (cause) =>
        new CryptoLibraryLoadError({
          message: "The service loaded the crypto library, but it cannot hash the note tree.",
          cause,
        }),
    );

const startWithPool = (
  env: Env,
  config: VerifierConfig,
  poolConfig: VerifierPoolConfig,
  deps: PoolVerifierDeps,
): Promise<Result<RunningPoolVerifier, PoolVerifierStartError>> =>
  Result.gen(async function* () {
    const limits = yield* loadVerifyConfig(env);
    yield* Result.await(loadCryptoLibrary());
    const chain = poolChain(config.rpcUrl, poolConfig.pool.address);
    const chainId = yield* Result.await(chain.chainId());
    let view = yield* emptyView();
    let readFailed = false;
    const follower = followLogs({
      fromBlock: poolConfig.pool.fromBlock,
      maxBlocks: poolConfig.logRange,
      intervalMs: poolConfig.pollMs,
      head: async () => {
        const head = await chain.head();
        readFailed = head.isErr();
        return head;
      },
      read: async (range) => {
        const logs = await chain.readLogs(range);
        readFailed = logs.isErr();
        return logs;
      },
      apply: (logs) => {
        view = addPoolLogs(view, logs);
      },
      onError: deps.onReadError,
    });
    const transact: TransactDeps = {
      chain: poolTransactChain({
        chainId,
        pool: poolConfig.pool.address,
        chain,
        view: () => view,
        retries: SNAPSHOT_RETRIES,
        retryMs: SNAPSHOT_RETRY_MS,
        sleep,
      }),
      networkFee: limits.networkFee,
      maxProofBytes: limits.maxProofBytes,
      verifyProof: deps.verifyProof ?? libraryVerifyProof,
    };
    const services = poolResultServices({
      chainId,
      pool: poolConfig.pool.address,
      view: () => view,
      readState: chain.readState,
      transact,
      pollMs: poolConfig.pollMs,
      landTimeoutMs: poolConfig.landTimeoutMs,
      now: () => Date.now(),
      sleep,
    });
    const healthy = (): boolean => !readFailed && view.notes.status === "synced";
    const started = await startVerifier(env, services, { transact, healthy });
    if (started.isErr()) {
      await follower.stop();
    }
    const running = yield* started;
    const committer: ShieldCommitter | undefined =
      config.nodeId === config.leaderId
        ? startShieldCommitter({
            view: () => view,
            submit: running.submit,
            maxBatch: poolConfig.commitBatch,
            intervalMs: poolConfig.pollMs,
            onOutcome: deps.onCommit,
          })
        : undefined;
    return Result.ok({
      ...running,
      poolView: () => view,
      poolBlock: follower.lastBlock,
      close: async () => {
        await committer?.stop();
        await follower.stop();
        await running.close();
      },
    });
  });

const withoutPool = async (
  env: Env,
): Promise<Result<RunningPoolVerifier, PoolVerifierStartError>> =>
  (await startVerifier(env)).map((running) => ({
    ...running,
    poolView: () => undefined,
    poolBlock: () => undefined,
  }));

export const startPoolVerifier = (
  env: Env,
  deps: PoolVerifierDeps = LOG_POOL_EVENTS,
): Promise<Result<RunningPoolVerifier, PoolVerifierStartError>> =>
  Result.gen(async function* () {
    const poolConfig = yield* loadVerifierPoolConfig(env);
    if (poolConfig === undefined) {
      return Result.ok(yield* Result.await(withoutPool(env)));
    }
    const config = yield* loadVerifierConfig(env);
    return Result.ok(yield* Result.await(startWithPool(env, config, poolConfig, deps)));
  });
