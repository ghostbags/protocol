import { setTimeout as sleep } from "node:timers/promises";
import type { Result } from "better-result";
import { Hono } from "hono";
import { createTestClient, http, parseEther } from "viem";
import { foundry } from "viem/chains";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vite-plus/test";
import { chainBalanceReader, runMonitor, runRelayer, serveApp } from "../../src/index.ts";
import type { RunningService, WireAlert } from "../../src/index.ts";
import { startCommittee, stopAll } from "../committee-nodes.ts";
import { TEST_POOL } from "../result-fields.ts";
import type { Anvil } from "./anvil.ts";
import { anvilPort, startAnvil } from "./anvil.ts";

const RELAYER_ADDRESS = "0x14dC79964da2C08b23698B3D3cc7Ca32193d9955";
const MIN_BALANCE = parseEther("0.01");

let anvil: Anvil | undefined;
const running: Array<RunningService> = [];

const ready = (): Anvil => anvil ?? expect.fail("The local chain did not start.");

beforeAll(async () => {
  const port = anvilPort() ?? expect.fail("Set ANVIL_PORT to run the chain tests.");
  const started = await startAnvil(port);
  anvil = started.isOk() ? started.value : expect.fail(started.error);
});

afterEach(async () => {
  await Promise.all(running.splice(0).map((service) => service.close()));
  await stopAll();
});

afterAll(async () => {
  await anvil?.stop();
});

const urlOf = (port: number): string => `http://127.0.0.1:${port}`;

const keep = async (served: Result<RunningService, { message: string }>): Promise<number> => {
  if (served.isErr()) {
    return expect.fail(served.error.message);
  }
  running.push(served.value);
  return served.value.port;
};

const isWireAlert = (value: unknown): value is WireAlert =>
  typeof value === "object" &&
  value !== null &&
  !Array.isArray(value) &&
  Object.values(value).every((field) => typeof field === "string");

const webhookReceiver = async () => {
  const received: Array<WireAlert> = [];
  const app = new Hono().post("/hook", async (c) => {
    const body: unknown = await c.req.json();
    if (isWireAlert(body)) {
      received.push(body);
    }
    return c.text("ok");
  });
  const port = await keep(await serveApp(app, { hostname: "127.0.0.1", port: 0 }));
  return { url: `${urlOf(port)}/hook`, received: () => received };
};

const eventually = async (check: () => boolean, what: string): Promise<void> => {
  for (let waited = 0; waited < 10_000; waited += 20) {
    if (check()) {
      return;
    }
    await sleep(20);
  }
  expect.fail(`Timed out: ${what}`);
};

const setBalance = (value: bigint): Promise<void> =>
  createTestClient({ chain: foundry, mode: "anvil", transport: http(ready().rpcUrl) }).setBalance({
    address: RELAYER_ADDRESS,
    value,
  });

describe("the monitor on a local chain", () => {
  it("alerts when the relayer balance is low, when it is enough again, and when the relayer stops", async () => {
    const { leader, nodes } = await startCommittee();
    const relayer = await runRelayer(
      {
        address: RELAYER_ADDRESS,
        feedUrls: [urlOf(leader.port), urlOf(nodes[2]?.port ?? 0)],
        pool: TEST_POOL,
        retryMs: 50,
        http: { hostname: "127.0.0.1", port: 0 },
      },
      () => expect.fail("The relayer must not send in this test."),
    );
    if (relayer.isErr()) {
      return expect.fail(relayer.error.message);
    }
    const relayerUrl = urlOf(relayer.value.port);
    const receiver = await webhookReceiver();
    await setBalance(parseEther("0.004"));
    const monitor = await runMonitor(
      {
        targets: [{ name: "relayer", url: relayerUrl }],
        pollMs: 50,
        timeoutMs: 1000,
        rules: { failuresToAlert: 2, minBalance: MIN_BALANCE },
        webhookUrl: receiver.url,
        http: { hostname: "127.0.0.1", port: 0 },
      },
      { readBalance: chainBalanceReader(ready().rpcUrl, 1000), log: () => undefined },
    );
    await keep(monitor);

    await eventually(() => receiver.received().length === 1, "the low-balance alert");
    await setBalance(parseEther("1"));
    await eventually(() => receiver.received().length === 2, "the balance-recovered alert");
    await relayer.value.close();
    await eventually(() => receiver.received().length === 3, "the service-down alert");

    expect(receiver.received()).toMatchObject([
      {
        kind: "low-balance",
        service: "relayer",
        address: RELAYER_ADDRESS,
        balance: "4000000000000000",
        minBalance: "10000000000000000",
      },
      { kind: "balance-recovered", balance: "1000000000000000000" },
      {
        kind: "service-down",
        state: "down",
        reason: "The health route does not answer.",
        url: relayerUrl,
      },
    ]);
    return undefined;
  });
});
