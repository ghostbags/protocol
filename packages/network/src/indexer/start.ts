import { Result } from "better-result";
import { CryptoLibraryLoadError, loadCryptoLibrary } from "../shared/crypto-library.ts";
import type { Env } from "../shared/env.ts";
import type { ListenConfig, ListenError, RunningService } from "../shared/http.ts";
import { serveApp } from "../shared/http.ts";
import { createIndexerApp } from "./app.ts";
import { addBundleLogs, EMPTY_BUNDLE_INDEX } from "./bundles.ts";
import type { BundleIndex } from "./bundles.ts";
import type { IndexerConfig, IndexerConfigError } from "./config.ts";
import { loadIndexerConfig } from "./config.ts";
import { directoryReader } from "./directory-logs.ts";
import type { ChainReadError, LogFollower, ReadFailure } from "./log-follower.ts";
import { confirmedHead, followLogs } from "./log-follower.ts";
import { addNoteLogs, emptyNoteIndex } from "./notes.ts";
import type { NoteIndex } from "./notes.ts";
import { poolReader } from "./pool-logs.ts";
import { shieldLogReader } from "./shield-logs.ts";
import { addShieldMemoLogs, EMPTY_SHIELD_MEMO_INDEX } from "./shield-memos.ts";
import type { ShieldMemoIndex } from "./shield-memos.ts";

export type IndexerStartError = IndexerConfigError | CryptoLibraryLoadError | ListenError;

export type RunningIndexer = RunningService & {
  readonly directoryBlock: () => bigint | undefined;
  readonly poolBlock: () => bigint | undefined;
  readonly notes: () => NoteIndex | undefined;
  readonly shieldMemos: () => ShieldMemoIndex | undefined;
};

type NotesFeed = {
  readonly follower: LogFollower;
  readonly notes: () => NoteIndex;
};

type ShieldMemosFeed = {
  readonly follower: LogFollower;
  readonly shieldMemos: () => ShieldMemoIndex;
};

type Head = () => Promise<Result<bigint, ChainReadError>>;

const reportReadError = (error: ReadFailure): void => {
  console.error(`indexer: ${error.message} It tries again.`);
};

const reportDivergence = (before: NoteIndex, after: NoteIndex): void => {
  if (before.status === "synced" && after.status === "diverged") {
    console.error(`indexer: ${after.divergence.message}`);
  }
};

const stopAll = async (followers: ReadonlyArray<LogFollower | undefined>): Promise<void> => {
  await Promise.all(followers.map((follower) => follower?.stop()));
};

const serveOrStop = async (
  app: Readonly<Pick<ReturnType<typeof createIndexerApp>, "fetch">>,
  listen: ListenConfig,
  followers: ReadonlyArray<LogFollower | undefined>,
): Promise<Result<RunningService, ListenError>> => {
  const served = await serveApp(app, listen);
  if (served.isErr()) {
    await stopAll(followers);
  }
  return served;
};

const followNotes = (
  config: IndexerConfig,
  head: Head,
  empty: NoteIndex,
): NotesFeed | undefined => {
  if (config.pool === undefined) {
    return undefined;
  }
  const reader = poolReader(config.rpcUrl, config.pool.address);
  let notes = empty;
  const follower = followLogs({
    fromBlock: config.pool.fromBlock,
    maxBlocks: config.logRange,
    intervalMs: config.pollIntervalMs,
    head,
    read: reader.read,
    apply: (logs) => {
      const next = addNoteLogs(notes, logs);
      reportDivergence(notes, next);
      notes = next;
    },
    onError: reportReadError,
  });
  return { follower, notes: () => notes };
};

const followShieldMemos = (config: IndexerConfig, head: Head): ShieldMemosFeed | undefined => {
  if (config.pool === undefined) {
    return undefined;
  }
  const reader = shieldLogReader(config.rpcUrl, config.pool.address);
  let shieldMemos = EMPTY_SHIELD_MEMO_INDEX;
  const follower = followLogs({
    fromBlock: config.pool.fromBlock,
    maxBlocks: config.logRange,
    intervalMs: config.pollIntervalMs,
    head,
    read: reader.read,
    apply: (logs) => {
      shieldMemos = addShieldMemoLogs(shieldMemos, logs);
    },
    onError: reportReadError,
  });
  return { follower, shieldMemos: () => shieldMemos };
};

const loadEmptyNotes = async (
  config: IndexerConfig,
): Promise<Result<NoteIndex | undefined, CryptoLibraryLoadError>> =>
  config.pool === undefined
    ? Result.ok(undefined)
    : (await loadCryptoLibrary()).andThen(() =>
        emptyNoteIndex().mapError(
          (cause) =>
            new CryptoLibraryLoadError({
              message: "The service loaded the crypto library, but it cannot hash the note tree.",
              cause,
            }),
        ),
      );

export const startIndexer = (env: Env): Promise<Result<RunningIndexer, IndexerStartError>> =>
  Result.gen(async function* () {
    const config = yield* loadIndexerConfig(env);
    const empty = yield* Result.await(loadEmptyNotes(config));
    const reader = directoryReader(config.rpcUrl, config.directory.address);
    const head = confirmedHead(reader.head, config.confirmations);
    let bundles: BundleIndex = EMPTY_BUNDLE_INDEX;
    const follower = followLogs({
      fromBlock: config.directory.fromBlock,
      maxBlocks: config.logRange,
      intervalMs: config.pollIntervalMs,
      head,
      read: reader.read,
      apply: (logs) => {
        bundles = addBundleLogs(bundles, logs);
      },
      onError: reportReadError,
    });
    const feed = empty === undefined ? undefined : followNotes(config, head, empty);
    const notes = (): NoteIndex | undefined => feed?.notes();
    const shieldFeed = followShieldMemos(config, head);
    const shieldMemos = (): ShieldMemoIndex | undefined => shieldFeed?.shieldMemos();
    const poolBlock = (): bigint | undefined => feed?.follower.lastBlock();
    const app = createIndexerApp({
      bundles: () => bundles,
      directoryBlock: follower.lastBlock,
      notes,
      poolBlock,
      shieldMemos,
    });
    const followers = [follower, feed?.follower, shieldFeed?.follower];
    const service = yield* Result.await(serveOrStop(app, config.http, followers));
    return Result.ok({
      port: service.port,
      directoryBlock: follower.lastBlock,
      poolBlock,
      notes,
      shieldMemos,
      close: async () => {
        await stopAll(followers);
        await service.close();
      },
    });
  });
