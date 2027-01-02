import { Result } from "better-result";
import type { ChainReadError } from "../indexer/log-follower.ts";
import type { CryptoLibraryLoadError } from "../shared/crypto-library.ts";
import { loadCryptoLibrary } from "../shared/crypto-library.ts";
import type { Env, EnvError } from "../shared/env.ts";
import type { ListenError, RunningService } from "../shared/http.ts";
import { serveApp } from "../shared/http.ts";
import { createVerifierApp } from "./app.ts";
import type { Committee, VerifierConfigError, VerifierConfig } from "./config.ts";
import { loadVerifierConfig } from "./config.ts";
import type { ResultServices, SubmitResult, LandResult } from "./leader.ts";
import { createLeader, ResultNotLandedError } from "./leader.ts";
import type { NonceStoreReadError } from "./nonce-store.ts";
import { fileNonceStore } from "./nonce-store.ts";
import type { UnlandedStoreReadError } from "./unlanded-store.ts";
import { fileUnlandedStore, unlandedFileFor } from "./unlanded-store.ts";
import { toPendingResult } from "../shared/pending-result.ts";
import type { PendingFeed } from "./pending.ts";
import { createPendingFeed, pushToPeers } from "./pending.ts";
import { createRateLimiter } from "../shared/rate-limit.ts";
import { indexerNotes, poolReads, poolTransactChain } from "./pool-chain.ts";
import type { ProofStatuses } from "./proof-status.ts";
import { createProofStatuses } from "./proof-status.ts";
import type { BuildResult } from "./result.ts";
import { buildNoResults } from "./result.ts";
import { openResultSigner } from "./signer.ts";
import type { TransactChain, TransactDeps, VerifyProof } from "./transact.ts";
import { buildTransact, libraryVerifyProof } from "./transact.ts";
import type { VerifyConfig } from "./verify-config.ts";
import { loadVerifyConfig } from "./verify-config.ts";
import { maxVerifyBodyBytes } from "./verify-route.ts";

export type VerifierStartError =
  | VerifierConfigError
  | EnvError
  | CryptoLibraryLoadError
  | ChainReadError
  | NonceStoreReadError
  | UnlandedStoreReadError
  | ListenError;

export type VerifierOptions = {
  readonly transactChain?: TransactChain;
  readonly verifyProof?: VerifyProof;
  readonly now?: () => number;
};

const INDEXER_RETRIES = 20;
const INDEXER_RETRY_MS = 500;

export type RunningVerifier = RunningService & {
  readonly submit: SubmitResult;
};

export const NO_RESULT_SERVICES: ResultServices = {
  build: buildNoResults,
  land: (result) =>
    Promise.resolve(
      Result.err(
        new ResultNotLandedError({
          nonce: result.fields.nonce,
          message: "This node has no way to send a result to the chain.",
        }),
      ),
    ),
};

const publishThenLand =
  (config: VerifierConfig, feed: PendingFeed, land: LandResult): LandResult =>
  async (result) => {
    const pending = toPendingResult(config.committee, result);
    feed.publish(pending);
    const [landed] = await Promise.all([
      land(result),
      pushToPeers(
        { nodeId: config.nodeId, nodeUrls: config.nodeUrls, timeoutMs: config.cosignTimeoutMs },
        pending,
      ),
    ]);
    if (landed.isOk()) {
      feed.landed(result.fields.nonce);
    }
    return landed;
  };

const trackProofStatus =
  (committee: Committee, statuses: ProofStatuses, land: LandResult): LandResult =>
  async (result) => {
    const transact = result.fields.kind === "transact";
    const pending = toPendingResult(committee, result);
    if (transact) {
      statuses.signed(pending);
    }
    const landed = await land(result);
    if (transact && landed.isOk()) {
      statuses.landed(pending);
    }
    return landed;
  };

const withTransact =
  (transact: BuildResult, other: BuildResult): BuildResult =>
  (request) =>
    request.kind === "transact" ? transact(request) : other(request);

const readPoolChain = (
  rpcUrl: string,
  verify: VerifyConfig,
): Promise<Result<TransactChain | undefined, ChainReadError>> => {
  const pool = verify.pool;
  if (pool === undefined) {
    return Promise.resolve(Result.ok(undefined));
  }
  const reads = poolReads(rpcUrl, pool.address);
  return reads.chainId().then((chainId) =>
    chainId.andThen((id) =>
      poolTransactChain({
        chainId: id,
        pool: pool.address,
        reads,
        notes: indexerNotes(pool.indexerUrl),
        retries: INDEXER_RETRIES,
        retryMs: INDEXER_RETRY_MS,
      }),
    ),
  );
};

const transactChainFor = async (
  rpcUrl: string,
  verify: VerifyConfig,
  options: VerifierOptions,
): Promise<Result<TransactChain | undefined, CryptoLibraryLoadError | ChainReadError>> => {
  if (options.transactChain === undefined && verify.pool === undefined) {
    return Result.ok(undefined);
  }
  const loaded = await loadCryptoLibrary();
  if (loaded.isErr()) {
    return loaded;
  }
  return options.transactChain === undefined
    ? readPoolChain(rpcUrl, verify)
    : Result.ok(options.transactChain);
};

export const startVerifier = (
  env: Env,
  services: ResultServices = NO_RESULT_SERVICES,
  options: VerifierOptions = {},
): Promise<Result<RunningVerifier, VerifierStartError>> =>
  Result.gen(async function* () {
    const config = yield* loadVerifierConfig(env);
    const verify = yield* loadVerifyConfig(env);
    const chain = yield* Result.await(transactChainFor(config.rpcUrl, verify, options));
    const key = { publicKey: config.publicKey, secretKey: config.secretKey };
    const signer = yield* Result.await(
      openResultSigner({ nodeId: config.nodeId, key, store: fileNonceStore(config.nonceFile) }),
    );
    const transact: TransactDeps | undefined =
      chain === undefined
        ? undefined
        : {
            chain,
            networkFee: verify.networkFee,
            maxProofBytes: verify.maxProofBytes,
            verifyProof: options.verifyProof ?? libraryVerifyProof,
          };
    const build =
      transact === undefined
        ? services.build
        : withTransact(buildTransact(transact), services.build);
    const feed = createPendingFeed();
    const statuses = createProofStatuses();
    const land = trackProofStatus(
      config.committee,
      statuses,
      publishThenLand(config, feed, services.land),
    );
    const unlanded = fileUnlandedStore(unlandedFileFor(config.nonceFile));
    const lastUnlanded = yield* Result.await(unlanded.load());
    const submit = createLeader({
      ...config,
      ...services,
      build,
      land,
      key,
      signer,
      unlanded,
      lastUnlanded,
    });
    const app = createVerifierApp({
      feed,
      nodeId: config.nodeId,
      leaderId: config.leaderId,
      committee: config.committee,
      signer,
      build,
      pool: services.pool,
      verify: {
        nodeId: config.nodeId,
        leaderId: config.leaderId,
        committee: config.committee,
        nodeUrls: config.nodeUrls,
        key,
        transact,
        submit,
        statuses,
        limiter: createRateLimiter({
          limit: verify.rateLimit,
          windowMs: verify.rateWindowMs,
          now: options.now ?? Date.now,
        }),
        clientIp: config.clientIp,
        waitMs: verify.waitMs,
        forwardTimeoutMs: verify.waitMs + config.cosignTimeoutMs * 2,
        maxBodyBytes: maxVerifyBodyBytes(verify.maxProofBytes),
      },
    });
    const service = yield* Result.await(serveApp(app, config.http));
    return Result.ok({ ...service, submit });
  });
