import { Result } from "better-result";
import type { Env } from "../shared/env.ts";
import type { ListenError, RunningService } from "../shared/http.ts";
import { serveApp } from "../shared/http.ts";
import { createVerifierApp } from "./app.ts";
import type { VerifierConfigError, VerifierConfig } from "./config.ts";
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
import { buildNoResults } from "./result.ts";
import { openResultSigner } from "./signer.ts";

export type VerifierStartError =
  | VerifierConfigError
  | NonceStoreReadError
  | UnlandedStoreReadError
  | ListenError;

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

export const startVerifier = (
  env: Env,
  services: ResultServices = NO_RESULT_SERVICES,
): Promise<Result<RunningVerifier, VerifierStartError>> =>
  Result.gen(async function* () {
    const config = yield* loadVerifierConfig(env);
    const key = { publicKey: config.publicKey, secretKey: config.secretKey };
    const signer = yield* Result.await(
      openResultSigner({ nodeId: config.nodeId, key, store: fileNonceStore(config.nonceFile) }),
    );
    const feed = createPendingFeed();
    const app = createVerifierApp({
      feed,
      nodeId: config.nodeId,
      leaderId: config.leaderId,
      committee: config.committee,
      signer,
      build: services.build,
      pool: services.pool,
    });
    const unlanded = fileUnlandedStore(unlandedFileFor(config.nonceFile));
    const lastUnlanded = yield* Result.await(unlanded.load());
    const land = publishThenLand(config, feed, services.land);
    const submit = createLeader({
      ...config,
      ...services,
      land,
      key,
      signer,
      unlanded,
      lastUnlanded,
    });
    const service = yield* Result.await(serveApp(app, config.http));
    return Result.ok({ ...service, submit });
  });
