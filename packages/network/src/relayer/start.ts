import { Result } from "better-result";
import type { Address } from "viem";
import type { ListenConfig, ListenError, RunningService } from "../shared/http.ts";
import { createServiceApp, serveApp } from "../shared/http.ts";
import { subscribePending } from "./feed-client.ts";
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
        onResult: (result) => {
          void relayer.receive(result).then(onOutcome);
        },
      }),
    );
    const status = (): RelayerStatus => ({
      feeds: feeds.map((feed) => ({ connected: feed.connected() })),
      sent: relayer.sent(),
      lastLandedNonce: relayer.lastLandedNonce(),
    });
    const closeFeeds = async (): Promise<void> => {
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
