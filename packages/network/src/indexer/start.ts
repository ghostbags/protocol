import { Result } from "better-result";
import type { Env } from "../shared/env.ts";
import type { ListenConfig, ListenError, RunningService } from "../shared/http.ts";
import { serveApp } from "../shared/http.ts";
import { createIndexerApp } from "./app.ts";
import { addBundleLogs, EMPTY_BUNDLE_INDEX } from "./bundles.ts";
import type { BundleIndex } from "./bundles.ts";
import type { IndexerConfigError } from "./config.ts";
import { loadIndexerConfig } from "./config.ts";
import { directoryReader } from "./directory-logs.ts";
import type { LogFollower, ReadFailure } from "./log-follower.ts";
import { followLogs } from "./log-follower.ts";

export type IndexerStartError = IndexerConfigError | ListenError;

export type RunningIndexer = RunningService & {
  readonly directoryBlock: () => bigint | undefined;
};

const reportReadError = (error: ReadFailure): void => {
  console.error(`indexer: ${error.message} It tries again.`);
};

const serveOrStop = async (
  app: Readonly<Pick<ReturnType<typeof createIndexerApp>, "fetch">>,
  listen: ListenConfig,
  follower: LogFollower,
): Promise<Result<RunningService, ListenError>> => {
  const served = await serveApp(app, listen);
  if (served.isErr()) {
    await follower.stop();
  }
  return served;
};

export const startIndexer = (env: Env): Promise<Result<RunningIndexer, IndexerStartError>> =>
  Result.gen(async function* () {
    const config = yield* loadIndexerConfig(env);
    const reader = directoryReader(config.rpcUrl, config.directory.address);
    let bundles: BundleIndex = EMPTY_BUNDLE_INDEX;
    const follower = followLogs({
      fromBlock: config.directory.fromBlock,
      maxBlocks: config.logRange,
      intervalMs: config.pollIntervalMs,
      head: reader.head,
      read: reader.read,
      apply: (logs) => {
        bundles = addBundleLogs(bundles, logs);
      },
      onError: reportReadError,
    });
    const app = createIndexerApp({ bundles: () => bundles, directoryBlock: follower.lastBlock });
    const service = yield* Result.await(serveOrStop(app, config.http, follower));
    return Result.ok({
      port: service.port,
      directoryBlock: follower.lastBlock,
      close: async () => {
        await follower.stop();
        await service.close();
      },
    });
  });
