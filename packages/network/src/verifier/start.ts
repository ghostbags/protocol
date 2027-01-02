import { Result } from "better-result";
import type { Env } from "../shared/env.ts";
import type { ListenError, RunningService } from "../shared/http.ts";
import { serveApp } from "../shared/http.ts";
import { createVerifierApp } from "./app.ts";
import type { VerifierConfigError } from "./config.ts";
import { loadVerifierConfig } from "./config.ts";
import type { NonceStoreReadError } from "./nonce-store.ts";
import { fileNonceStore } from "./nonce-store.ts";
import { buildNoResults } from "./result.ts";
import { openResultSigner } from "./signer.ts";

export type VerifierStartError = VerifierConfigError | NonceStoreReadError | ListenError;

export const startVerifier = (env: Env): Promise<Result<RunningService, VerifierStartError>> =>
  Result.gen(async function* () {
    const config = yield* loadVerifierConfig(env);
    const signer = yield* Result.await(
      openResultSigner({
        nodeId: config.nodeId,
        key: { publicKey: config.publicKey, secretKey: config.secretKey },
        store: fileNonceStore(config.nonceFile),
      }),
    );
    const app = createVerifierApp({
      nodeId: config.nodeId,
      leaderId: config.leaderId,
      committee: config.committee,
      signer,
      build: buildNoResults,
    });
    const service = yield* Result.await(serveApp(app, config.http));
    return Result.ok(service);
  });
