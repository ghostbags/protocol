import { Result } from "better-result";
import type { ChainReadError } from "../indexer/log-follower.ts";
import type { Env, EnvError } from "../shared/env.ts";
import type { ListenError, RunningService } from "../shared/http.ts";
import { serveApp } from "../shared/http.ts";
import { createScreenerApp } from "./app.ts";
import type { ScreenerKeyMismatchError } from "./chain.ts";
import { checkScreenerKey, screeningPoolReader, readPoolScreening } from "./chain.ts";
import { loadScreenerConfig } from "./config.ts";
import type { FetchText, LoadSanctionsListError } from "./sanctions-source.ts";
import { sanctionsSource } from "./sanctions-source.ts";
import type { SendScreeningBatch } from "./pool.ts";
import type { RoundReport, Screener, ScreeningOutcome } from "./screener.ts";
import { createScreener } from "./screener.ts";
import { batchSender } from "./send.ts";
import { batchSigner } from "./signer.ts";

export type ScreenerStartError =
  | EnvError
  | ChainReadError
  | ScreenerKeyMismatchError
  | LoadSanctionsListError
  | ListenError;

export type RunningScreener = RunningService & {
  readonly screener: Screener;
};

export type ScreenerStartDeps = {
  readonly fetchText?: FetchText;
  readonly now?: () => Date;
  readonly onOutcome?: (outcome: ScreeningOutcome) => void;
  readonly wrapSend?: (send: SendScreeningBatch) => SendScreeningBatch;
};

const describeOutcome = (outcome: ScreeningOutcome): string => {
  const batch = `${outcome.decision} [${outcome.shieldIds.join(", ")}]`;
  switch (outcome.status) {
    case "sent":
      return `screener: sent ${batch} in ${outcome.txHash}`;
    case "failed":
      return `screener: did not send ${batch} (${outcome.reason})`;
    default: {
      const unreachable: never = outcome;
      return unreachable;
    }
  }
};

export const logScreeningOutcome = (outcome: ScreeningOutcome): void => {
  console.info(describeOutcome(outcome));
};

const logRound = (report: RoundReport): void => {
  if (report.status === "chain-error") {
    console.error(`screener: ${report.message} It tries again.`);
  }
};

type Repeater = { readonly stop: () => Promise<void> };

const repeat = (task: () => Promise<void>, intervalMs: number): Repeater => {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running: Promise<void> = Promise.resolve();
  const next = (): void => {
    timer = setTimeout(() => {
      running = task().finally(() => {
        if (!stopped) {
          next();
        }
      });
    }, intervalMs);
  };
  next();
  return {
    stop: async () => {
      stopped = true;
      clearTimeout(timer);
      await running;
    },
  };
};

const defaultFetchText: FetchText = (url) => fetch(url);

const sendAsIs = (send: SendScreeningBatch): SendScreeningBatch => send;

export const startScreener = (
  env: Env,
  deps: ScreenerStartDeps = {},
): Promise<Result<RunningScreener, ScreenerStartError>> =>
  Result.gen(async function* () {
    const config = yield* loadScreenerConfig(env);
    const onChain = yield* Result.await(readPoolScreening(config.rpcUrl, config.pool));
    const screening = yield* checkScreenerKey(config.pool, config.key.publicKey, onChain);
    const source = sanctionsSource({
      url: config.sanctionsUrl,
      denyList: config.denyList,
      fetchText: deps.fetchText ?? defaultFetchText,
      now: deps.now ?? (() => new Date()),
    });
    yield* Result.await(source.refresh());
    const pool = screeningPoolReader(config.rpcUrl, config.pool);
    const screener = createScreener({
      pool,
      send: (deps.wrapSend ?? sendAsIs)(
        batchSender({ rpcUrl: config.rpcUrl, account: config.account, pool: config.pool }),
      ),
      sign: batchSigner({ key: config.key, chainId: screening.chainId, pool: config.pool }),
      list: () => source.current()?.list,
      maxBatch: config.maxBatch,
      onOutcome: deps.onOutcome ?? logScreeningOutcome,
    });
    const app = createScreenerApp({
      address: config.account.address,
      pool,
      decision: screener.decision,
      lastReport: screener.lastReport,
      sanctionsList: source.current,
    });
    const service = yield* Result.await(serveApp(app, config.http));
    const rounds = repeat(async () => logRound(await screener.round()), config.pollMs);
    const refreshes = repeat(async () => {
      const refreshed = await source.refresh();
      if (refreshed.isErr()) {
        console.error(`screener: ${refreshed.error.message} It keeps the last list.`);
      }
    }, config.listRefreshMs);
    return Result.ok({
      port: service.port,
      screener,
      close: async () => {
        await Promise.all([rounds.stop(), refreshes.stop()]);
        await service.close();
      },
    });
  });
