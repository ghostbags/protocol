import { describe, expect, it } from "vite-plus/test";
import { createScreenerApp, withDenyList } from "../src/index.ts";
import type { Decided, LoadedSanctionsList, RoundReport } from "../src/index.ts";
import { CLEAN, fakeScreeningPool, LISTED } from "./fake-screening-pool.ts";

const SENDER = "0xd49B620418D774b15A6b7bA86c3802682e6fBDe2";
const TX_HASH = `0x${"ab".repeat(32)}` as const;
const LOADED: LoadedSanctionsList = {
  list: withDenyList({ addresses: [] }, [LISTED]),
  updatedAt: new Date("2027-01-02T10:00:00Z"),
};

type AppSetup = {
  readonly decided?: ReadonlyArray<readonly [bigint, Decided]>;
  readonly withList?: boolean;
  readonly report?: RoundReport;
};

const appWith = (setup: AppSetup = {}) => {
  const pool = fakeScreeningPool();
  const app = createScreenerApp({
    address: SENDER,
    pool,
    decision: (shieldId) => setup.decided?.find(([id]) => id === shieldId)?.[1],
    lastReport: () => setup.report,
    sanctionsList: () => (setup.withList === true ? LOADED : undefined),
  });
  return { pool, app };
};

describe("GET /screen/status/{shieldId}", () => {
  it("shows a queued shield as waiting", async () => {
    const { pool, app } = appWith();
    pool.add(CLEAN);
    const response = await app.request("/screen/status/1");
    expect(response.status).toBe(200);
    expect(await response.json()).toStrictEqual({
      shieldId: "1",
      status: "waiting",
      transactionHash: null,
    });
  });

  it("shows the state on the chain and the transaction of the screener decision", async () => {
    const { pool, app } = appWith({
      decided: [[2n, { decision: "reject", txHash: TX_HASH }]],
    });
    pool.add(CLEAN);
    pool.add(LISTED);
    pool.setState(1n, "approved");
    pool.setState(2n, "rejected");
    expect(await (await app.request("/screen/status/1")).json()).toStrictEqual({
      shieldId: "1",
      status: "approved",
      transactionHash: null,
    });
    expect(await (await app.request("/screen/status/2")).json()).toStrictEqual({
      shieldId: "2",
      status: "rejected",
      transactionHash: TX_HASH,
    });
  });

  it("answers 404 for a shield that does not exist", async () => {
    const { app } = appWith();
    const response = await app.request("/screen/status/9");
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ error: "UnknownShield" });
  });

  it("answers 400 for a shield id that is not a whole number from 1", async () => {
    const { app } = appWith();
    for (const id of ["0", "-1", "abc", "1.5", "01", `1${"0".repeat(80)}`]) {
      const response = await app.request(`/screen/status/${id}`);
      expect(response.status, id).toBe(400);
      expect(await response.json()).toMatchObject({ error: "InvalidShieldId" });
    }
  });

  it("answers 503 when the chain cannot be read", async () => {
    const { pool, app } = appWith();
    pool.add(CLEAN);
    pool.failReads(true);
    const response = await app.request("/screen/status/1");
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ error: "ChainUnavailable" });
  });
});

describe("GET /health", () => {
  it("reports the sender, the sanctions list and the last round", async () => {
    const { app } = appWith({
      withList: true,
      report: { status: "done", shieldCount: 4n, batches: 1 },
    });
    expect(await (await app.request("/health")).json()).toStrictEqual({
      service: "screener",
      status: "ok",
      address: SENDER,
      sanctionsList: { addresses: 1, updatedAt: "2027-01-02T10:00:00.000Z" },
      shieldCount: "4",
    });
  });

  it("is degraded before the first round and when the chain cannot be read", async () => {
    const before = appWith({ withList: true }).app;
    expect(await (await before.request("/health")).json()).toMatchObject({
      status: "degraded",
      shieldCount: null,
    });
    const chainDown = appWith({
      withList: true,
      report: { status: "chain-error", message: "down" },
    }).app;
    expect(await (await chainDown.request("/health")).json()).toMatchObject({
      status: "degraded",
    });
  });

  it("is degraded without a sanctions list", async () => {
    const { app } = appWith({ report: { status: "no-list" } });
    expect(await (await app.request("/health")).json()).toMatchObject({
      status: "degraded",
      sanctionsList: null,
    });
  });
});
