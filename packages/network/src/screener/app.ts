import { Hono } from "hono";
import type { Address, Hex } from "viem";
import type { HealthStatus } from "../shared/health.ts";
import { healthRoute, healthStatus } from "../shared/health.ts";
import { createServiceApp } from "../shared/http.ts";
import type { ScreeningPoolReader, ShieldState } from "./pool.ts";
import type { LoadedSanctionsList } from "./sanctions-source.ts";
import type { Decided, RoundReport } from "./screener.ts";

export const SCREEN_STATUS_PATH = "/screen/status/:shieldId";

export type WireShieldStatus = {
  readonly shieldId: string;
  readonly status: ShieldState;
  readonly transactionHash: Hex | null;
};

export type ScreenerHealth = {
  readonly service: "screener";
  readonly status: HealthStatus;
  readonly address: Address;
  readonly sanctionsList: { readonly addresses: number; readonly updatedAt: string } | null;
  readonly shieldCount: string | null;
};

export type ScreenerAppDeps = {
  readonly address: Address;
  readonly pool: ScreeningPoolReader;
  readonly decision: (shieldId: bigint) => Decided | undefined;
  readonly lastReport: () => RoundReport | undefined;
  readonly sanctionsList: () => LoadedSanctionsList | undefined;
};

const SHIELD_ID = /^[1-9][0-9]{0,77}$/;
const MAX_UINT256 = 2n ** 256n - 1n;

export const parseShieldId = (value: string): bigint | undefined => {
  const id = SHIELD_ID.test(value) ? BigInt(value) : undefined;
  return id !== undefined && id <= MAX_UINT256 ? id : undefined;
};

const INVALID_SHIELD_ID = {
  error: "InvalidShieldId",
  message: "The shield id must be a whole number from 1 to 2^256 - 1, with no leading zero.",
} as const;

const CHAIN_UNAVAILABLE = {
  error: "ChainUnavailable",
  message: "The screener cannot read the pool now. Try again later.",
} as const;

export const screenerHealth = (
  deps: Omit<ScreenerAppDeps, "pool" | "decision">,
): ScreenerHealth => {
  const loaded = deps.sanctionsList();
  const report = deps.lastReport();
  return {
    service: "screener",
    status: healthStatus(loaded !== undefined && report?.status === "done"),
    address: deps.address,
    sanctionsList:
      loaded === undefined
        ? null
        : { addresses: loaded.list.addresses.length, updatedAt: loaded.updatedAt.toISOString() },
    shieldCount: report?.status === "done" ? report.shieldCount.toString() : null,
  };
};

const statusRoutes = (deps: ScreenerAppDeps) =>
  new Hono().get(SCREEN_STATUS_PATH, async (c) => {
    const shieldId = parseShieldId(c.req.param("shieldId"));
    if (shieldId === undefined) {
      return c.json(INVALID_SHIELD_ID, 400);
    }
    const read = await deps.pool.shield(shieldId);
    return read.match<Response>({
      ok: (shield) =>
        c.json({
          shieldId: shield.id.toString(),
          status: shield.state,
          transactionHash: deps.decision(shield.id)?.txHash ?? null,
        } satisfies WireShieldStatus),
      err: (error) =>
        error.match({
          UnknownShieldError: ({ message }) => c.json({ error: "UnknownShield", message }, 404),
          ChainReadError: () => c.json(CHAIN_UNAVAILABLE, 503),
        }),
    });
  });

export const createScreenerApp = (deps: ScreenerAppDeps) =>
  createServiceApp()
    .route(
      "/",
      healthRoute(() => screenerHealth(deps)),
    )
    .route("/", statusRoutes(deps));
