import { Hono } from "hono";

export const HEALTH_PATH = "/health";

export type HealthStatus = "ok" | "degraded";

export type ServiceHealth = {
  readonly service: string;
  readonly status: HealthStatus;
};

export const healthStatus = (healthy: boolean): HealthStatus => (healthy ? "ok" : "degraded");

export const HEALTH_HEADERS = {
  "cache-control": "no-store",
  "access-control-allow-origin": "*",
} as const;

export const healthRoute = <T extends ServiceHealth>(read: () => T): Hono =>
  new Hono().get(HEALTH_PATH, (c) => c.json(read(), 200, HEALTH_HEADERS));
