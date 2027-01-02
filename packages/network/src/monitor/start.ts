import { setTimeout as sleep } from "node:timers/promises";
import { Result } from "better-result";
import type { Address } from "viem";
import type { Env, EnvError } from "../shared/env.ts";
import type { ListenError, RunningService } from "../shared/http.ts";
import { serveApp } from "../shared/http.ts";
import type { PostAlert } from "./alerts.ts";
import { deliverAlerts, describeAlert, queueAlerts, webhookPoster } from "./alerts.ts";
import { createMonitorApp } from "./app.ts";
import type { ReadBalance } from "./balance.ts";
import { chainBalanceReader } from "./balance.ts";
import type { Alert, BalanceCheck, HealthCheck, ServiceStep, ServiceView } from "./checks.ts";
import { initialView, stepService } from "./checks.ts";
import type { MonitorSettings } from "./config.ts";
import { loadMonitorConfig } from "./config.ts";
import { checkHealth } from "./health-client.ts";

export type MonitorDeps = {
  readonly readBalance: ReadBalance | undefined;
  readonly now?: () => Date;
  readonly log?: (line: string) => void;
};

export type RunningMonitor = RunningService & {
  readonly views: () => ReadonlyArray<ServiceView>;
  readonly pendingAlerts: () => number;
};

const healthAddress = (view: ServiceView, health: HealthCheck): Address | undefined =>
  (health.status === "up" ? health.health.address : undefined) ?? view.address ?? undefined;

const checkBalance = async (
  readBalance: ReadBalance | undefined,
  address: Address | undefined,
): Promise<BalanceCheck> => {
  if (readBalance === undefined || address === undefined) {
    return { status: "none" };
  }
  const read = await readBalance(address);
  return read.isOk()
    ? { status: "read", address, balance: read.value }
    : { status: "failed", address };
};

const logLine = (line: string): void => {
  console.info(line);
};

export const runMonitor = (
  settings: MonitorSettings,
  deps: MonitorDeps,
): Promise<Result<RunningMonitor, ListenError>> =>
  Result.gen(async function* () {
    const now = deps.now ?? (() => new Date());
    const log = deps.log ?? logLine;
    const post: PostAlert | undefined =
      settings.webhookUrl === undefined
        ? undefined
        : webhookPoster(settings.webhookUrl, settings.timeoutMs);
    let views: ReadonlyArray<ServiceView> = settings.targets.map(initialView);
    let pending: ReadonlyArray<Alert> = [];
    const controller = new AbortController();

    const checkService = async (view: ServiceView, at: string): Promise<ServiceStep> => {
      const health = await checkHealth(view.url, settings.timeoutMs);
      const balance = await checkBalance(deps.readBalance, healthAddress(view, health));
      return stepService(view, { health, balance, at }, settings.rules);
    };

    const deliver = async (alerts: ReadonlyArray<Alert>): Promise<void> => {
      if (post === undefined) {
        return;
      }
      const waiting = queueAlerts(pending, alerts);
      pending = await deliverAlerts(waiting, post);
      if (pending.length > 0) {
        log(
          `monitor: the alert webhook did not take ${pending.length} alerts. It tries again at the next check.`,
        );
      }
    };

    const checkAll = async (): Promise<void> => {
      const at = now().toISOString();
      const steps = await Promise.all(views.map((view) => checkService(view, at)));
      views = steps.map((step) => step.view);
      const alerts = steps.flatMap((step) => step.alerts);
      for (const alert of alerts) {
        log(describeAlert(alert));
      }
      await deliver(alerts);
    };

    const loop = async (): Promise<void> => {
      while (!controller.signal.aborted) {
        await checkAll();
        await Result.tryPromise(() =>
          sleep(settings.pollMs, undefined, { signal: controller.signal }),
        );
      }
    };

    const app = createMonitorApp({ views: () => views, pendingAlerts: () => pending.length });
    const service = yield* Result.await(serveApp(app, settings.http));
    const looping = loop();
    return Result.ok({
      port: service.port,
      views: () => views,
      pendingAlerts: () => pending.length,
      close: async () => {
        controller.abort();
        await looping;
        await service.close();
      },
    });
  });

export type MonitorStartError = EnvError | ListenError;

export const startMonitor = (env: Env): Promise<Result<RunningMonitor, MonitorStartError>> =>
  Result.gen(async function* () {
    const config = yield* loadMonitorConfig(env);
    const readBalance =
      config.rpcUrl === undefined ? undefined : chainBalanceReader(config.rpcUrl, config.timeoutMs);
    const running = yield* Result.await(runMonitor(config, { readBalance }));
    return Result.ok(running);
  });
