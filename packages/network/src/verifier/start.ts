import { Result } from "better-result";
import {
  archiveSignedProofs,
  readArchiveUrl,
  ARCHIVE_ATTEMPTS,
  ARCHIVE_QUEUE_RETRY_MS,
  ARCHIVE_RETRY_MS,
  ARCHIVE_TIMEOUT_MS,
  ARCHIVE_URL_ENV,
  logArchiveOutcome,
} from "../archive/archive-client.ts";
import type { Archiver } from "../archive/archive-client.ts";
import { fileUploadQueue, uploadQueueFolderFor } from "../archive/upload-queue.ts";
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
import type { ProofStatuses } from "./proof-status.ts";
import { createProofStatuses } from "./proof-status.ts";
import { buildNoResults } from "./result.ts";
import { openResultSigner } from "./signer.ts";
import type { TransactDeps } from "./transact.ts";
import { loadVerifyConfig } from "./verify-config.ts";
import { maxInternalBodyBytes, maxVerifyBodyBytes } from "./verify-route.ts";
import { sleep } from "./pool-services.ts";

export type VerifierStartError =
  | VerifierConfigError
  | EnvError
  | NonceStoreReadError
  | UnlandedStoreReadError
  | ListenError;

export type VerifierOptions = {
  readonly transact?: TransactDeps;
  readonly now?: () => number;
  readonly healthy?: () => boolean;
};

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

const startArchiver = (committee: Committee, url: string, nonceFile: string): Archiver =>
  archiveSignedProofs({
    url,
    committee,
    attempts: ARCHIVE_ATTEMPTS,
    retryMs: ARCHIVE_RETRY_MS,
    timeoutMs: ARCHIVE_TIMEOUT_MS,
    sleep,
    onOutcome: logArchiveOutcome,
    queue: fileUploadQueue(uploadQueueFolderFor(nonceFile)),
  });

const retryOnTimer = (archiver: Archiver | undefined): (() => void) => {
  if (archiver === undefined) {
    return () => undefined;
  }
  void archiver.retryQueued();
  const timer = setInterval(() => {
    void archiver.retryQueued();
  }, ARCHIVE_QUEUE_RETRY_MS);
  return () => {
    clearInterval(timer);
  };
};

export const warnWithoutArchive = (config: VerifierConfig, url: string | undefined): void => {
  if (url === undefined && config.nodeId === config.leaderId) {
    console.warn(
      `verifier: ${ARCHIVE_URL_ENV} is not set, so this Leader stores no proof in the Proof archive.`,
    );
  }
};

export const startVerifier = (
  env: Env,
  services: ResultServices = NO_RESULT_SERVICES,
  options: VerifierOptions = {},
): Promise<Result<RunningVerifier, VerifierStartError>> =>
  Result.gen(async function* () {
    const config = yield* loadVerifierConfig(env);
    const verify = yield* loadVerifyConfig(env);
    const archiveUrl = yield* readArchiveUrl(env);
    const key = { publicKey: config.publicKey, secretKey: config.secretKey };
    const signer = yield* Result.await(
      openResultSigner({ nodeId: config.nodeId, key, store: fileNonceStore(config.nonceFile) }),
    );
    const feed = createPendingFeed();
    const statuses = createProofStatuses();
    const land = trackProofStatus(
      config.committee,
      statuses,
      publishThenLand(config, feed, services.land),
    );
    warnWithoutArchive(config, archiveUrl);
    const archiver =
      archiveUrl === undefined
        ? undefined
        : startArchiver(config.committee, archiveUrl, config.nonceFile);
    const onSigned = archiver?.onSigned;
    const unlanded = fileUnlandedStore(unlandedFileFor(config.nonceFile));
    const lastUnlanded = yield* Result.await(unlanded.load());
    const submit = createLeader({
      ...config,
      ...services,
      land,
      key,
      signer,
      onSigned,
      unlanded,
      lastUnlanded,
    });
    const app = createVerifierApp({
      feed,
      nodeId: config.nodeId,
      leaderId: config.leaderId,
      committee: config.committee,
      signer,
      build: services.build,
      pool: services.pool,
      internalBodyBytes: maxInternalBodyBytes(verify.maxProofBytes),
      healthy: options.healthy,
      verify: {
        nodeId: config.nodeId,
        leaderId: config.leaderId,
        committee: config.committee,
        nodeUrls: config.nodeUrls,
        key,
        transact: options.transact,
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
    const stopRetries = retryOnTimer(archiver);
    return Result.ok({
      ...service,
      submit,
      close: async () => {
        stopRetries();
        await service.close();
        await archiver?.close();
      },
    });
  });
