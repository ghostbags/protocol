import { Result } from "better-result";
import type { Address } from "viem";
import { getAddress, isAddress } from "viem";
import type { HealthStatus } from "../shared/health.ts";
import { HEALTH_PATH } from "../shared/health.ts";
import type { HealthCheck, ObservedHealth } from "./checks.ts";

export const NO_ANSWER = "The health route does not answer.";
export const INVALID_BODY = "The health route gives no valid health body.";
export const MAX_HEALTH_BODY = 65_536;

const isObject = (value: unknown): value is object =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const addressOf = (value: unknown): Address | undefined =>
  typeof value === "string" && isAddress(value, { strict: false }) ? getAddress(value) : undefined;

const isHealthStatus = (value: unknown): value is HealthStatus =>
  value === "ok" || value === "degraded";

export const parseHealth = (body: unknown): ObservedHealth | undefined =>
  isObject(body) &&
  "service" in body &&
  typeof body.service === "string" &&
  "status" in body &&
  isHealthStatus(body.status)
    ? {
        service: body.service,
        status: body.status,
        address: "address" in body ? addressOf(body.address) : undefined,
        body,
      }
    : undefined;

export const healthUrl = (baseUrl: string): string => `${baseUrl}${HEALTH_PATH}`;

const down = (reason: string): HealthCheck => ({ status: "down", reason });

const readBody = (text: string): HealthCheck => {
  const health =
    text.length <= MAX_HEALTH_BODY
      ? Result.try(() => parseHealth(JSON.parse(text))).unwrapOr(undefined)
      : undefined;
  return health === undefined ? down(INVALID_BODY) : { status: "up", health };
};

const answerOf = async (
  response: Readonly<Pick<Response, "status" | "text">>,
): Promise<HealthCheck> => {
  const text = await Result.tryPromise(() => response.text());
  if (response.status !== 200) {
    return down(`The health route answers with status ${response.status}.`);
  }
  return text.isOk() ? readBody(text.value) : down(NO_ANSWER);
};

export const checkHealth = async (baseUrl: string, timeoutMs: number): Promise<HealthCheck> => {
  const response = await Result.tryPromise(() =>
    fetch(healthUrl(baseUrl), {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(timeoutMs),
    }),
  );
  return response.isOk() ? answerOf(response.value) : down(NO_ANSWER);
};
