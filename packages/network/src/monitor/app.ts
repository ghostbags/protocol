import { Hono } from "hono";
import type { Address } from "viem";
import type { HealthStatus } from "../shared/health.ts";
import { HEALTH_HEADERS, healthRoute, healthStatus } from "../shared/health.ts";
import { createServiceApp } from "../shared/http.ts";
import type { ServiceState, ServiceView } from "./checks.ts";

export const MONITOR_STATUS_PATH = "/status";

export type WireServiceView = {
  readonly name: string;
  readonly url: string;
  readonly state: ServiceState;
  readonly reason: string | null;
  readonly checkedAt: string | null;
  readonly health: unknown;
  readonly address: Address | null;
  readonly balance: string | null;
  readonly lowBalance: boolean;
};

export type WireStatus = {
  readonly service: "monitor";
  readonly status: HealthStatus;
  readonly services: ReadonlyArray<WireServiceView>;
};

export type MonitorHealth = {
  readonly service: "monitor";
  readonly status: HealthStatus;
  readonly services: number;
  readonly pendingAlerts: number;
};

export type MonitorAppDeps = {
  readonly views: () => ReadonlyArray<ServiceView>;
  readonly pendingAlerts: () => number;
};

const wireView = (view: ServiceView): WireServiceView => ({
  name: view.name,
  url: view.url,
  state: view.state,
  reason: view.reason ?? null,
  checkedAt: view.checkedAt ?? null,
  health: view.health?.body ?? null,
  address: view.address ?? null,
  balance: view.balance === undefined ? null : view.balance.toString(),
  lowBalance: view.lowBalance,
});

const isWell = (view: ServiceView): boolean => view.state === "ok" && !view.lowBalance;

export const monitorStatus = (views: ReadonlyArray<ServiceView>): WireStatus => ({
  service: "monitor",
  status: healthStatus(views.every(isWell)),
  services: views.map(wireView),
});

const reasonText = (view: ServiceView): string =>
  view.reason === undefined ? "" : ` (${view.reason})`;

const balanceText = (view: ServiceView): string => (view.lowBalance ? ", low balance" : "");

export const statusText = (views: ReadonlyArray<ServiceView>): string =>
  [
    `Ghost Bags network: ${monitorStatus(views).status}`,
    ...views.map(
      (view) => `${view.name}: ${view.state}${reasonText(view)}${balanceText(view)} ${view.url}`,
    ),
    "",
  ].join("\n");

export const monitorHealth = (deps: MonitorAppDeps): MonitorHealth => ({
  service: "monitor",
  status: healthStatus(deps.pendingAlerts() === 0),
  services: deps.views().length,
  pendingAlerts: deps.pendingAlerts(),
});

const statusRoutes = (deps: MonitorAppDeps) =>
  new Hono()
    .get(MONITOR_STATUS_PATH, (c) =>
      c.body(JSON.stringify(monitorStatus(deps.views())), 200, {
        ...HEALTH_HEADERS,
        "content-type": "application/json",
      }),
    )
    .get("/", (c) => c.text(statusText(deps.views()), 200, HEALTH_HEADERS));

export const createMonitorApp = (deps: MonitorAppDeps) =>
  createServiceApp()
    .route(
      "/",
      healthRoute(() => monitorHealth(deps)),
    )
    .route("/", statusRoutes(deps));
