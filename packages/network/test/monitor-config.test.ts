import { describe, expect, it } from "vite-plus/test";
import { loadMonitorConfig, MONITOR_ENV, startMonitor } from "../src/index.ts";

const monitorEnv = (
  overrides: Readonly<Record<string, string | undefined>> = {},
): Readonly<Record<string, string | undefined>> => ({
  MONITOR_SERVICES: "verifier-1=http://127.0.0.1:1, relayer=https://relayer.example/base/",
  PORT: "0",
  ...overrides,
});

describe("loadMonitorConfig", () => {
  it("reads the services, the defaults and the port", () => {
    const config = loadMonitorConfig(monitorEnv());
    if (config.isErr()) {
      return expect.fail(config.error.message);
    }
    expect(config.value).toStrictEqual({
      targets: [
        { name: "verifier-1", url: "http://127.0.0.1:1" },
        { name: "relayer", url: "https://relayer.example/base" },
      ],
      pollMs: 30_000,
      timeoutMs: 5000,
      rules: { failuresToAlert: 2, minBalance: undefined },
      rpcUrl: undefined,
      webhookUrl: undefined,
      http: { hostname: "127.0.0.1", port: 0 },
    });
    return undefined;
  });

  it("checks balances with a default minimum of 0.01 OKB when it has an RPC URL", () => {
    const config = loadMonitorConfig(monitorEnv({ RPC_URL: "http://127.0.0.1:2" }));
    expect(config.isOk() && config.value.rpcUrl).toBe("http://127.0.0.1:2");
    expect(config.isOk() && config.value.rules.minBalance).toBe(10_000_000_000_000_000n);
  });

  it("reads every optional value", () => {
    const config = loadMonitorConfig(
      monitorEnv({
        RPC_URL: "http://127.0.0.1:2",
        MONITOR_MIN_BALANCE_WEI: "50000000000000000000",
        MONITOR_POLL_MS: "250",
        MONITOR_TIMEOUT_MS: "100",
        MONITOR_FAILURES: "3",
        MONITOR_WEBHOOK_URL: "https://hooks.example/alert",
      }),
    );
    expect(config.isOk() && config.value).toMatchObject({
      pollMs: 250,
      timeoutMs: 100,
      rules: { failuresToAlert: 3, minBalance: 50_000_000_000_000_000_000n },
      webhookUrl: "https://hooks.example/alert",
    });
  });

  it("refuses to start without services", () => {
    const config = loadMonitorConfig(monitorEnv({ MONITOR_SERVICES: undefined }));
    expect(config.isErr() && config.error).toMatchObject({
      _tag: "EnvVarMissingError",
      variable: "MONITOR_SERVICES",
    });
  });

  it("needs an RPC URL for a minimum balance", () => {
    const config = loadMonitorConfig(monitorEnv({ MONITOR_MIN_BALANCE_WEI: "1" }));
    expect(config.isErr() && config.error).toMatchObject({
      _tag: "EnvVarMissingError",
      variable: "RPC_URL",
    });
  });

  it.each([
    [MONITOR_ENV.services, "relayer"],
    [MONITOR_ENV.services, "relayer=ftp://relayer.example"],
    [MONITOR_ENV.services, "Relayer=http://relayer.example"],
    [MONITOR_ENV.services, "relayer=http://a.example,relayer=http://b.example"],
    [MONITOR_ENV.services, "relayer=http://a.example,"],
    [MONITOR_ENV.pollMs, "0"],
    [MONITOR_ENV.timeoutMs, "60001"],
    [MONITOR_ENV.failures, "0"],
    [MONITOR_ENV.minBalance, "-1"],
    [MONITOR_ENV.minBalance, "0x10"],
    [MONITOR_ENV.webhookUrl, "hooks.example"],
  ])("refuses a bad %s", (variable, value) => {
    const config = loadMonitorConfig(
      monitorEnv({ RPC_URL: "http://127.0.0.1:2", [variable]: value }),
    );
    expect(config.isErr() && config.error).toMatchObject({ _tag: "EnvVarInvalidError", variable });
  });

  it("never puts the webhook URL in an error message", () => {
    const secret = "https://hooks.example/T000/B000/secret-token";
    const config = loadMonitorConfig(monitorEnv({ MONITOR_WEBHOOK_URL: secret, PORT: "x" }));
    const webhook = loadMonitorConfig(
      monitorEnv({ MONITOR_WEBHOOK_URL: "ftp://hooks.example/secret-token" }),
    );
    expect(config.isErr() && config.error.message).not.toContain("secret-token");
    expect(webhook.isErr() && webhook.error.message).not.toContain("secret-token");
  });
});

describe("startMonitor", () => {
  it("does not start without services", async () => {
    const started = await startMonitor(monitorEnv({ MONITOR_SERVICES: undefined }));
    expect(started.isErr() && started.error).toMatchObject({
      _tag: "EnvVarMissingError",
      variable: "MONITOR_SERVICES",
    });
  });

  it("serves its health and status routes on the port from the environment", async () => {
    const started = await startMonitor(
      monitorEnv({ MONITOR_SERVICES: "relayer=http://127.0.0.1:1", MONITOR_TIMEOUT_MS: "200" }),
    );
    if (started.isErr()) {
      return expect.fail(started.error.message);
    }
    const health = await fetch(`http://127.0.0.1:${started.value.port}/health`);
    const status = await fetch(`http://127.0.0.1:${started.value.port}/status`);
    await started.value.close();

    expect(await health.json()).toMatchObject({ service: "monitor", services: 1 });
    expect(await status.json()).toMatchObject({ services: [{ name: "relayer" }] });
    return undefined;
  });
});
