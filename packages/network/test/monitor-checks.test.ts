import { describe, expect, it } from "vite-plus/test";
import { initialView, stepService } from "../src/index.ts";
import type { BalanceCheck, HealthCheck, MonitorRules, ServiceView } from "../src/index.ts";

const TARGET = { name: "relayer", url: "http://relayer.example" };
const ADDRESS = "0xd49B620418D774b15A6b7bA86c3802682e6fBDe2";
const AT = "2027-01-03T10:00:00.000Z";
const RULES: MonitorRules = { failuresToAlert: 2, minBalance: 1000n };

const OK: HealthCheck = {
  status: "up",
  health: { service: "relayer", status: "ok", address: ADDRESS, body: { sent: 1 } },
};
const DEGRADED: HealthCheck = {
  status: "up",
  health: { service: "relayer", status: "degraded", address: ADDRESS, body: {} },
};
const DOWN: HealthCheck = { status: "down", reason: "The health route does not answer." };
const NO_BALANCE: BalanceCheck = { status: "none" };
const balanceOf = (balance: bigint): BalanceCheck => ({
  status: "read",
  address: ADDRESS,
  balance,
});

const run = (
  checks: ReadonlyArray<readonly [HealthCheck, BalanceCheck]>,
  rules: MonitorRules = RULES,
) =>
  checks.reduce<{ view: ServiceView; alerts: ReadonlyArray<unknown> }>(
    (state, [health, balance]) => {
      const next = stepService(state.view, { health, balance, at: AT }, rules);
      return { view: next.view, alerts: [...state.alerts, ...next.alerts] };
    },
    { view: initialView(TARGET), alerts: [] },
  );

describe("stepService", () => {
  it("starts with an unknown state and no alert", () => {
    expect(initialView(TARGET)).toStrictEqual({
      name: "relayer",
      url: "http://relayer.example",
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
  });

  it("records a healthy service and its balance without an alert", () => {
    const { view, alerts } = run([[OK, balanceOf(5000n)]]);

    expect(alerts).toStrictEqual([]);
    expect(view).toMatchObject({
      state: "ok",
      failures: 0,
      address: ADDRESS,
      balance: 5000n,
      checkedAt: AT,
      health: OK.status === "up" ? OK.health : undefined,
    });
  });

  it("sends one service-down alert after the set number of failed checks in a row", () => {
    expect(run([[DOWN, NO_BALANCE]]).alerts).toStrictEqual([]);

    const { view, alerts } = run([
      [DOWN, NO_BALANCE],
      [DEGRADED, NO_BALANCE],
      [DOWN, NO_BALANCE],
    ]);

    expect(alerts).toStrictEqual([
      {
        kind: "service-down",
        service: "relayer",
        url: "http://relayer.example",
        state: "degraded",
        reason: "The health route says degraded.",
        at: AT,
      },
    ]);
    expect(view).toMatchObject({ state: "down", failures: 3, healthAlert: true });
  });

  it("counts failures again after a good check", () => {
    const { alerts } = run([
      [DOWN, NO_BALANCE],
      [OK, NO_BALANCE],
      [DOWN, NO_BALANCE],
    ]);

    expect(alerts).toStrictEqual([]);
  });

  it("alerts at the first failure when the rule is 1", () => {
    const { alerts } = run([[DOWN, NO_BALANCE]], { ...RULES, failuresToAlert: 1 });

    expect(alerts).toMatchObject([
      { kind: "service-down", state: "down", reason: "The health route does not answer." },
    ]);
  });

  it("sends a recovered alert when a service that had an alert is ok again", () => {
    const { view, alerts } = run([
      [DOWN, NO_BALANCE],
      [DOWN, NO_BALANCE],
      [OK, NO_BALANCE],
      [OK, NO_BALANCE],
    ]);

    expect(alerts).toStrictEqual([
      expect.objectContaining({ kind: "service-down" }),
      { kind: "service-recovered", service: "relayer", url: "http://relayer.example", at: AT },
    ]);
    expect(view).toMatchObject({ state: "ok", failures: 0, healthAlert: false });
  });

  it("keeps the last health body and address while the service is down", () => {
    const { view } = run([
      [OK, NO_BALANCE],
      [DOWN, NO_BALANCE],
    ]);

    expect(view).toMatchObject({
      state: "down",
      reason: "The health route does not answer.",
      address: ADDRESS,
      health: OK.status === "up" ? OK.health : undefined,
    });
  });

  it("sends one low-balance alert when the balance falls under the minimum", () => {
    const { view, alerts } = run([
      [OK, balanceOf(1000n)],
      [OK, balanceOf(999n)],
      [OK, balanceOf(998n)],
    ]);

    expect(alerts).toStrictEqual([
      {
        kind: "low-balance",
        service: "relayer",
        url: "http://relayer.example",
        address: ADDRESS,
        balance: 999n,
        minBalance: 1000n,
        at: AT,
      },
    ]);
    expect(view).toMatchObject({ balance: 998n, lowBalance: true });
  });

  it("sends a balance-recovered alert when the balance is at the minimum again", () => {
    const { view, alerts } = run([
      [OK, balanceOf(10n)],
      [OK, balanceOf(1000n)],
    ]);

    expect(alerts).toStrictEqual([
      expect.objectContaining({ kind: "low-balance", balance: 10n }),
      {
        kind: "balance-recovered",
        service: "relayer",
        url: "http://relayer.example",
        address: ADDRESS,
        balance: 1000n,
        minBalance: 1000n,
        at: AT,
      },
    ]);
    expect(view.lowBalance).toBe(false);
  });

  it("keeps the last balance and sends no alert when the balance read fails", () => {
    const { view, alerts } = run([
      [OK, balanceOf(10n)],
      [OK, { status: "failed", address: ADDRESS }],
    ]);

    expect(alerts).toHaveLength(1);
    expect(view).toMatchObject({ balance: 10n, lowBalance: true });
  });

  it("does not check the balance when there is no minimum", () => {
    const { view, alerts } = run([[OK, balanceOf(0n)]], { ...RULES, minBalance: undefined });

    expect(alerts).toStrictEqual([]);
    expect(view).toMatchObject({ balance: 0n, lowBalance: false });
  });
});
