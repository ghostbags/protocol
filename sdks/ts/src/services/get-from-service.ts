import { Result } from "better-result";
import { fetchFromTransport } from "../shell/fetch-from-transport.ts";
import type { HttpTransport, ServiceTransport } from "../transports/types.ts";
import { ServiceRequestFailedError, ServiceRequestsFailedError } from "./service-errors.ts";

export type ServiceResponse = {
  readonly status: number;
  readonly body: unknown;
};

const failed = (transport: HttpTransport, cause: unknown): ServiceRequestFailedError =>
  new ServiceRequestFailedError({
    url: transport.url,
    message: `The service at ${transport.url} gave no usable answer.`,
    cause,
  });

export type ServiceRequest = {
  readonly path: string;
  readonly method: "GET" | "POST";
  readonly body?: string;
  readonly timeoutMs?: number;
  readonly tryNextOn: (status: number) => boolean;
};

const FIRST_SERVER_ERROR = 500;

const isServerError = (status: number): boolean => status >= FIRST_SERVER_ERROR;

const serviceUrl = (base: string, path: string): string =>
  new URL(path.replace(/^\//, ""), base.endsWith("/") ? base : `${base}/`).toString();

const fetchOnce = (
  transport: HttpTransport,
  request: ServiceRequest,
): Promise<Result<Response, ServiceRequestFailedError>> =>
  Result.tryPromise({
    try: () =>
      fetchFromTransport(transport, {
        url: serviceUrl(transport.url, request.path),
        method: request.method,
        body: request.body,
        timeoutMs: request.timeoutMs,
      }),
    catch: (cause) => failed(transport, cause),
  });

const readBody = (
  transport: HttpTransport,
  request: ServiceRequest,
  response: Readonly<Pick<Response, "status" | "json">>,
): Promise<Result<ServiceResponse, ServiceRequestFailedError>> =>
  request.tryNextOn(response.status)
    ? Promise.resolve(Result.err(failed(transport, `The service answered ${response.status}.`)))
    : Result.tryPromise({
        try: async (): Promise<ServiceResponse> => {
          const body: unknown = await response.json();
          return { status: response.status, body };
        },
        catch: (cause) => failed(transport, cause),
      });

const requestOnce = async (
  transport: HttpTransport,
  request: ServiceRequest,
): Promise<Result<ServiceResponse, ServiceRequestFailedError>> =>
  Result.gen(async function* () {
    const response = yield* Result.await(fetchOnce(transport, request));
    return readBody(transport, request, response);
  });

const transportsOf = (transport: ServiceTransport): ReadonlyArray<HttpTransport> =>
  transport.type === "http" ? [transport] : transport.transports;

export const requestService = async (
  transport: ServiceTransport,
  request: ServiceRequest,
): Promise<Result<ServiceResponse, ServiceRequestsFailedError>> => {
  const failures: Array<ServiceRequestFailedError> = [];
  for (const one of transportsOf(transport)) {
    const answer = await requestOnce(one, request);
    if (answer.isOk()) {
      return Result.ok(answer.value);
    }
    failures.push(answer.error);
  }
  return Result.err(
    new ServiceRequestsFailedError({
      failures,
      message: `No service gave a usable answer (${failures.length} tried).`,
    }),
  );
};

export const getFromService = (
  transport: ServiceTransport,
  path: string,
): Promise<Result<ServiceResponse, ServiceRequestsFailedError>> =>
  requestService(transport, { path, method: "GET", tryNextOn: isServerError });
