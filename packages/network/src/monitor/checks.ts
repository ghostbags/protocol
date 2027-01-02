import type { Address } from "viem";
import type { HealthStatus } from "../shared/health.ts";

export type MonitorTarget = {
  readonly name: string;
  readonly url: string;
};

export type ObservedHealth = {
  readonly service: string;
  readonly status: HealthStatus;
  readonly address: Address | undefined;
  readonly body: unknown;
};

export type HealthCheck =
  | { readonly status: "up"; readonly health: ObservedHealth }
  | { readonly status: "down"; readonly reason: string };

export type BalanceCheck =
  | { readonly status: "none" }
  | { readonly status: "read"; readonly address: Address; readonly balance: bigint }
  | { readonly status: "failed"; readonly address: Address };

export type ServiceCheck = {
  readonly health: HealthCheck;
  readonly balance: BalanceCheck;
  readonly at: string;
};

export type MonitorRules = {
  readonly failuresToAlert: number;
  readonly minBalance: bigint | undefined;
};

export type ServiceState = "unknown" | "ok" | "degraded" | "down";

export type ServiceView = MonitorTarget & {
  readonly state: ServiceState;
  readonly reason: string | undefined;
  readonly failures: number;
  readonly healthAlert: boolean;
  readonly health: ObservedHealth | undefined;
  readonly address: Address | undefined;
  readonly balance: bigint | undefined;
  readonly lowBalance: boolean;
  readonly checkedAt: string | undefined;
};

type AlertBase = {
  readonly service: string;
  readonly url: string;
  readonly at: string;
};

type BalanceAlertFields = {
  readonly address: Address;
  readonly balance: bigint;
  readonly minBalance: bigint;
};

export type Alert =
  | (AlertBase & {
      readonly kind: "service-down";
      readonly state: "degraded" | "down";
      readonly reason: string;
    })
  | (AlertBase & { readonly kind: "service-recovered" })
  | (AlertBase & BalanceAlertFields & { readonly kind: "low-balance" })
  | (AlertBase & BalanceAlertFields & { readonly kind: "balance-recovered" });

export type ServiceStep = {
  readonly view: ServiceView;
  readonly alerts: ReadonlyArray<Alert>;
};

export const DEGRADED_REASON = "The health route says degraded.";

export const initialView = (target: MonitorTarget): ServiceView => ({
  name: target.name,
  url: target.url,
  state: "unknown",
  reason: undefined,
  failures: 0,
  healthAlert: false,
  health: undefined,
  address: undefined,
  balance: undefined,
  lowBalance: false,
  checkedAt: undefined,
});

type HealthOutcome = {
  readonly state: Exclude<ServiceState, "unknown">;
  readonly reason: string | undefined;
  readonly health: ObservedHealth | undefined;
};

const healthOutcome = (check: HealthCheck, last: ObservedHealth | undefined): HealthOutcome => {
  switch (check.status) {
    case "up":
      return check.health.status === "ok"
        ? { state: "ok", reason: undefined, health: check.health }
        : { state: "degraded", reason: DEGRADED_REASON, health: check.health };
    case "down":
      return { state: "down", reason: check.reason, health: last };
    default: {
      const unreachable: never = check;
      return unreachable;
    }
  }
};

const stepHealth = (view: ServiceView, check: ServiceCheck, rules: MonitorRules): ServiceStep => {
  const outcome = healthOutcome(check.health, view.health);
  const base = { service: view.name, url: view.url, at: check.at };
  const address = outcome.health?.address ?? view.address;
  const next = { ...view, ...outcome, address, checkedAt: check.at };
  if (outcome.state === "ok") {
    return {
      view: { ...next, failures: 0, healthAlert: false },
      alerts: view.healthAlert ? [{ ...base, kind: "service-recovered" }] : [],
    };
  }
  const failures = view.failures + 1;
  const opens = !view.healthAlert && failures >= rules.failuresToAlert;
  return {
    view: { ...next, failures, healthAlert: view.healthAlert || opens },
    alerts: opens
      ? [
          {
            ...base,
            kind: "service-down",
            state: outcome.state,
            reason: outcome.reason ?? DEGRADED_REASON,
          },
        ]
      : [],
  };
};

const stepBalance = (view: ServiceView, check: ServiceCheck, rules: MonitorRules): ServiceStep => {
  const { balance } = check;
  if (balance.status !== "read") {
    return { view, alerts: [] };
  }
  const withBalance = { ...view, balance: balance.balance };
  const { minBalance } = rules;
  if (minBalance === undefined) {
    return { view: withBalance, alerts: [] };
  }
  const low = balance.balance < minBalance;
  const fields = {
    service: view.name,
    url: view.url,
    address: balance.address,
    balance: balance.balance,
    minBalance,
    at: check.at,
  };
  if (low === view.lowBalance) {
    return { view: withBalance, alerts: [] };
  }
  return {
    view: { ...withBalance, lowBalance: low },
    alerts: [{ ...fields, kind: low ? "low-balance" : "balance-recovered" }],
  };
};

export const stepService = (
  view: ServiceView,
  check: ServiceCheck,
  rules: MonitorRules,
): ServiceStep => {
  const health = stepHealth(view, check, rules);
  const balance = stepBalance(health.view, check, rules);
  return { view: balance.view, alerts: [...health.alerts, ...balance.alerts] };
};
