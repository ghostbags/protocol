import { setTimeout as sleep } from "node:timers/promises";
import { Result } from "better-result";
import { Hono } from "hono";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { BalanceReadError, createServiceApp, runMonitor, serveApp } from "../src/index.ts";
import type {
  MonitorSettings,
  ReadBalance,
  RunningMonitor,
  RunningService,
  WireAlert,
} from "../src/index.ts";

const ADDRESS = "0xd49B620418D774b15A6b7bA86c3802682e6fBDe2";

const running: Array<RunningService> = [];

afterEach(async () => {
  await Promise.all(running.splice(0).map((service) => service.close()));
});

const urlOf = (port: number): string => `http://127.0.0.1:${port}`;

const serve = async (app: Readonly<Pick<Hono, "fetch">>): Promise<RunningService> => {
  const served = await serveApp(app, { hostname: "127.0.0.1", port: 0 });
  if (served.isErr()) {
    return expect.fail(served.error.message);
  }
  running.push(served.value);
  return served.value;
};

type FakeService = {
  readonly url: string;
  readonly set: (body: unknown) => void;
  readonly stop: () => Promise<void>;
};

const fakeService = async (body: unknown): Promise<FakeService> => {
  let health = body;
  const service = await serve(createServiceApp().get("/health", (c) => c.json(health)));
  return {
    url: urlOf(service.port),
    set: (next) => {
      health = next;
    },
    stop: () => service.close(),
  };
};

type Receiver = {
  readonly url: string;
  readonly received: () => ReadonlyArray<WireAlert>;
  readonly attempts: () => number;
};

const isWireAlert = (value: unknown): value is WireAlert =>
  typeof value === "object" &&
  value !== null &&
  !Array.isArray(value) &&
  Object.values(value).every((field) => typeof field === "string");

const webhookReceiver = async (failFirst = 0): Promise<Receiver> => {
  const received: Array<WireAlert> = [];
  let attempts = 0;
  const app = new Hono().post("/hook", async (c) => {
    attempts += 1;
    if (attempts <= failFirst) {
      return c.text("busy", 500);
    }
    const body: unknown = await c.req.json();
    if (isWireAlert(body) && c.req.header("content-type") === "application/json") {
      received.push(body);
    }
    return c.text("ok");
  });
  const service = await serve(app);
  return {
    url: `${urlOf(service.port)}/hook`,
    received: () => received,
    attempts: () => attempts,
  };
};

const RELAYER_OK = {
  service: "relayer",
  status: "ok",
  address: ADDRESS,
  feeds: [{ connected: true }, { connected: true }],
};
const RELAYER_DEGRADED = { ...RELAYER_OK, status: "degraded", feeds: [{ connected: false }] };
const VERIFIER_OK = { service: "verifier", status: "ok", nodeId: 1, lastNonce: null };

const settings = (
  targets: MonitorSettings["targets"],
  overrides: Partial<MonitorSettings> = {},
): MonitorSettings => ({
  targets,
  pollMs: 30,
  timeoutMs: 500,
  rules: { failuresToAlert: 2, minBalance: undefined },
  webhookUrl: undefined,
  http: { hostname: "127.0.0.1", port: 0 },
  ...overrides,
});

const monitor = async (
  given: MonitorSettings,
  readBalance: ReadBalance | undefined = undefined,
): Promise<RunningMonitor> => {
  const started = await runMonitor(given, { readBalance, log: () => undefined });
  if (started.isErr()) {
    return expect.fail(started.error.message);
  }
  running.push(started.value);
  return started.value;
};

const eventually = async (check: () => boolean, what: string): Promise<void> => {
  for (let waited = 0; waited < 5000; waited += 10) {
    if (check()) {
      return;
    }
    await sleep(10);
  }
  expect.fail(`Timed out: ${what}`);
};

const kinds = (receiver: Receiver): ReadonlyArray<unknown> =>
  receiver.received().map((alert) => alert["kind"]);

const statusOf = (service: RunningMonitor): Promise<Response> =>
  fetch(`${urlOf(service.port)}/status`);

describe("the monitor status route", () => {
  it("lists every service with its state and its health body", async () => {
    const relayer = await fakeService(RELAYER_OK);
    const verifier = await fakeService(VERIFIER_OK);
    const service = await monitor(
      settings([
        { name: "verifier-1", url: verifier.url },
        { name: "relayer", url: relayer.url },
      ]),
    );
    await eventually(() => service.views().every((view) => view.state === "ok"), "both ok");

    const response = await fetch(`${urlOf(service.port)}/status`);

    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
    expect(await response.json()).toStrictEqual({
      service: "monitor",
      status: "ok",
      services: [
        {
          name: "verifier-1",
          url: verifier.url,
          state: "ok",
          reason: null,
          checkedAt: expect.any(String),
          health: VERIFIER_OK,
          address: null,
          balance: null,
          lowBalance: false,
        },
        {
          name: "relayer",
          url: relayer.url,
          state: "ok",
          reason: null,
          checkedAt: expect.any(String),
          health: RELAYER_OK,
          address: ADDRESS,
          balance: null,
          lowBalance: false,
        },
      ],
    });
  });

  it("is degraded while one service is down, and shows why", async () => {
    const relayer = await fakeService(RELAYER_OK);
    const service = await monitor(settings([{ name: "relayer", url: relayer.url }]));
    await eventually(() => service.views()[0]?.state === "ok", "ok");
    await relayer.stop();
    await eventually(() => service.views()[0]?.state === "down", "down");

    expect(await (await statusOf(service)).json()).toMatchObject({
      status: "degraded",
      services: [
        {
          state: "down",
          reason: "The health route does not answer.",
          health: RELAYER_OK,
          address: ADDRESS,
        },
      ],
    });
  });

  it.each([
    ["a status code that is not 200", "/missing", "The health route answers with status 404."],
    ["a body with no service status", "/bad", "The health route gives no valid health body."],
  ])("marks a service down for %s", async (_what, path, reason) => {
    const app = createServiceApp().get("/bad/health", (c) => c.json({ status: "fine" }));
    const bad = await serve(app);
    const service = await monitor(
      settings([{ name: "indexer", url: `${urlOf(bad.port)}${path}` }]),
    );
    await eventually(() => service.views()[0]?.state === "down", "down");
    expect(service.views()[0]?.reason).toBe(reason);
  });

  it("serves a plain-text page and its own health route", async () => {
    const relayer = await fakeService(RELAYER_DEGRADED);
    const service = await monitor(settings([{ name: "relayer", url: relayer.url }]));
    await eventually(() => service.views()[0]?.state === "degraded", "degraded");

    const page = await fetch(`${urlOf(service.port)}/`);
    const health = await fetch(`${urlOf(service.port)}/health`);

    expect(page.headers.get("content-type")).toMatch(/^text\/plain/);
    expect(await page.text()).toContain(
      `relayer: degraded (The health route says degraded.) ${relayer.url}`,
    );
    expect(await health.json()).toStrictEqual({
      service: "monitor",
      status: "ok",
      services: 1,
      pendingAlerts: 0,
    });
  });
});

describe("the monitor alerts", () => {
  it("posts a service-down alert when the relayer is degraded, and a recovered alert after", async () => {
    const receiver = await webhookReceiver();
    const relayer = await fakeService(RELAYER_DEGRADED);
    await monitor(settings([{ name: "relayer", url: relayer.url }], { webhookUrl: receiver.url }));
    await eventually(() => receiver.received().length === 1, "the down alert");
    relayer.set(RELAYER_OK);
    await eventually(() => receiver.received().length === 2, "the recovered alert");
    await sleep(150);

    expect(receiver.received()).toStrictEqual([
      {
        source: "ghostbags-monitor",
        kind: "service-down",
        service: "relayer",
        url: relayer.url,
        at: expect.any(String),
        state: "degraded",
        reason: "The health route says degraded.",
        text: `relayer is degraded: The health route says degraded. (${relayer.url})`,
      },
      {
        source: "ghostbags-monitor",
        kind: "service-recovered",
        service: "relayer",
        url: relayer.url,
        at: expect.any(String),
        text: `relayer is ok again (${relayer.url})`,
      },
    ]);
  });

  it("posts a service-down alert when the relayer stops", async () => {
    const receiver = await webhookReceiver();
    const relayer = await fakeService(RELAYER_OK);
    const service = await monitor(
      settings([{ name: "relayer", url: relayer.url }], { webhookUrl: receiver.url }),
    );
    await eventually(() => service.views()[0]?.state === "ok", "ok");
    await relayer.stop();
    await eventually(() => receiver.received().length === 1, "the down alert");

    expect(receiver.received()[0]).toMatchObject({
      kind: "service-down",
      state: "down",
      reason: "The health route does not answer.",
    });
  });

  it("posts a low-balance alert for the address of the health route", async () => {
    const receiver = await webhookReceiver();
    const relayer = await fakeService(RELAYER_OK);
    const asked: Array<string> = [];
    const readBalance: ReadBalance = (address) => {
      asked.push(address);
      return Promise.resolve(Result.ok(4_000_000_000_000_000n));
    };
    const service = await monitor(
      settings([{ name: "relayer", url: relayer.url }], {
        webhookUrl: receiver.url,
        rules: { failuresToAlert: 2, minBalance: 10_000_000_000_000_000n },
      }),
      readBalance,
    );
    await eventually(() => receiver.received().length === 1, "the low-balance alert");

    expect(asked[0]).toBe(ADDRESS);
    expect(receiver.received()[0]).toStrictEqual({
      source: "ghostbags-monitor",
      kind: "low-balance",
      service: "relayer",
      url: relayer.url,
      at: expect.any(String),
      address: ADDRESS,
      balance: "4000000000000000",
      minBalance: "10000000000000000",
      text: `relayer has a low balance: 0.004 at ${ADDRESS}, under the minimum 0.01 (${relayer.url})`,
    });
    expect(await (await statusOf(service)).json()).toMatchObject({
      status: "degraded",
      services: [{ balance: "4000000000000000", lowBalance: true }],
    });
  });

  it("does not read a balance for a service with no address, and survives a failed read", async () => {
    const receiver = await webhookReceiver();
    const verifier = await fakeService(VERIFIER_OK);
    const relayer = await fakeService(RELAYER_OK);
    const asked: Array<string> = [];
    const readBalance: ReadBalance = (address) => {
      asked.push(address);
      return Promise.resolve(
        Result.err(new BalanceReadError({ address, message: "The RPC does not answer." })),
      );
    };
    const service = await monitor(
      settings(
        [
          { name: "verifier-1", url: verifier.url },
          { name: "relayer", url: relayer.url },
        ],
        { webhookUrl: receiver.url, rules: { failuresToAlert: 1, minBalance: 1n } },
      ),
      readBalance,
    );
    await eventually(() => asked.length >= 2, "2 balance reads");

    expect(new Set(asked)).toStrictEqual(new Set([ADDRESS]));
    expect(service.views().map((view) => view.state)).toStrictEqual(["ok", "ok"]);
    expect(receiver.received()).toStrictEqual([]);
  });

  it("posts an alert again at the next check when the webhook fails", async () => {
    const receiver = await webhookReceiver(2);
    const relayer = await fakeService(RELAYER_DEGRADED);
    const service = await monitor(
      settings([{ name: "relayer", url: relayer.url }], { webhookUrl: receiver.url }),
    );
    await eventually(() => receiver.received().length === 1, "the alert after 2 failures");
    await eventually(() => service.pendingAlerts() === 0, "no alert waits");

    expect(receiver.attempts()).toBe(3);
    expect(kinds(receiver)).toStrictEqual(["service-down"]);
  });
});
