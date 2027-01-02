import { Result } from "better-result";
import type { Env } from "../shared/env.ts";
import type { ListenError, RunningService } from "../shared/http.ts";
import { serveApp } from "../shared/http.ts";
import { createVerifierApp } from "./app.ts";
import type { VerifierConfigError } from "./config.ts";
import { loadVerifierConfig } from "./config.ts";
import type { ResultServices, SubmitResult } from "./leader.ts";
import { createLeader, ResultNotLandedError } from "./leader.ts";
import type { NonceStoreReadError } from "./nonce-store.ts";
import { fileNonceStore } from "./nonce-store.ts";
import type { UnlandedStoreReadError } from "./unlanded-store.ts";
import { fileUnlandedStore, unlandedFileFor } from "./unlanded-store.ts";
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
    const app = createVerifierApp({
      nodeId: config.nodeId,
      leaderId: config.leaderId,
      committee: config.committee,
      signer,
      build: services.build,
    });
    const unlanded = fileUnlandedStore(unlandedFileFor(config.nonceFile));
    const lastUnlanded = yield* Result.await(unlanded.load());
    const submit = createLeader({ ...config, ...services, key, signer, unlanded, lastUnlanded });
    const service = yield* Result.await(serveApp(app, config.http));
    return Result.ok({ ...service, submit });
  });
