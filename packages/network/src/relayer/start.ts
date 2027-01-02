import { Result } from "better-result";
import type { Address } from "viem";
import type { ListenConfig, ListenError, RunningService } from "../shared/http.ts";
import { createServiceApp, serveApp } from "../shared/http.ts";
import type { Env, EnvError } from "../shared/env.ts";
import type { ResultCall } from "./calls.ts";
import { poolCall } from "./calls.ts";
import { loadRelayerConfig } from "./config.ts";
import { DEFAULT_FEED_IDLE_MS, subscribePending } from "./feed-client.ts";
import { chainSender } from "./send.ts";
import type { RelayerStatus } from "./health.ts";
import { relayerHealthRoutes } from "./health.ts";
import type { ReceiveOutcome, SendResult } from "./relayer.ts";
import { createRelayer } from "./relayer.ts";

export type FeedUrls = readonly [string, string];

export type RelayerSettings = {
  readonly address: Address;
  readonly feedUrls: FeedUrls;
  readonly pool: Address;
  readonly retryMs: number;
  readonly idleMs?: number;
  readonly http: ListenConfig;
};

export type RunningRelayer = RunningService & {
  readonly status: () => RelayerStatus;
};

export type OnOutcome = (outcome: ReceiveOutcome) => void;

const ignoreOutcome: OnOutcome = () => undefined;

export const runRelayer = (
  settings: RelayerSettings,
  send: SendResult,
  onOutcome: OnOutcome = ignoreOutcome,
): Promise<Result<RunningRelayer, ListenError>> =>
  Result.gen(async function* () {
    const relayer = createRelayer({ pool: settings.pool, send });
    const feeds = settings.feedUrls.map((url) =>
      subscribePending({
        url,
        retryMs: settings.retryMs,
        idleMs: settings.idleMs ?? DEFAULT_FEED_IDLE_MS,
        onResult: (result) => {
          void relayer.receive(result).then(onOutcome);
        },
      }),
    );
    const status = (): RelayerStatus => ({
      feeds: feeds.map((feed) => ({ connected: feed.connected() })),
      sent: relayer.sent(),
      lastLandedNonce: relayer.lastLandedNonce(),
      failing: relayer.failing(),
    });
    const retries = setInterval(() => {
      void relayer.retry().then((outcome) => {
        if (outcome !== undefined) {
          onOutcome(outcome);
        }
      });
    }, settings.retryMs);
    const closeFeeds = async (): Promise<void> => {
      clearInterval(retries);
      await Promise.all(feeds.map((feed) => feed.close()));
    };
    const app = createServiceApp().route(
      "/",
      relayerHealthRoutes({ address: settings.address, status }),
    );
    const served = await serveApp(app, settings.http);
    if (served.isErr()) {
      await closeFeeds();
    }
    const service = yield* served;
    return Result.ok({
      port: service.port,
      status,
      close: async () => {
        await closeFeeds();
        await service.close();
      },
    });
  });

export type RelayerStartError = EnvError | ListenError;

const describeOutcome = (outcome: ReceiveOutcome): string => {
  switch (outcome.status) {
    case "sent":
      return `relayer: sent the result with nonce ${outcome.nonce} in ${outcome.txHash}`;
    case "skipped":
      return `relayer: skipped the result with nonce ${outcome.nonce} (${outcome.reason})`;
    case "failed":
      return `relayer: did not send the result with nonce ${outcome.nonce} (${outcome.reason})`;
    default: {
      const unreachable: never = outcome;
      return unreachable;
    }
  }
};

export const logOutcome: OnOutcome = (outcome) => {
  console.info(describeOutcome(outcome));
};

export const startRelayer = (
  env: Env,
  call: ResultCall = poolCall,
  onOutcome: OnOutcome = logOutcome,
): Promise<Result<RunningRelayer, RelayerStartError>> =>
  Result.gen(async function* () {
    const config = yield* loadRelayerConfig(env);
    const send = chainSender({ rpcUrl: config.rpcUrl, account: config.account, call });
    const running = yield* Result.await(runRelayer(config, send, onOutcome));
    return Result.ok(running);
  });
