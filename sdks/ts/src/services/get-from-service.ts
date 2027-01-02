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

const FIRST_SERVER_ERROR = 500;

const serviceUrl = (base: string, path: string): string =>
  new URL(path.replace(/^\//, ""), base.endsWith("/") ? base : `${base}/`).toString();

const fetchOnce = (
  transport: HttpTransport,
  path: string,
): Promise<Result<Response, ServiceRequestFailedError>> =>
  Result.tryPromise({
    try: () =>
      fetchFromTransport(transport, {
        url: serviceUrl(transport.url, path),
        headers: { accept: "application/json" },
      }),
    catch: (cause) => failed(transport, cause),
  });

const readBody = (
  transport: HttpTransport,
  response: Readonly<Pick<Response, "status" | "json">>,
): Promise<Result<ServiceResponse, ServiceRequestFailedError>> =>
  response.status >= FIRST_SERVER_ERROR
    ? Promise.resolve(Result.err(failed(transport, `The service answered ${response.status}.`)))
    : Result.tryPromise({
        try: async (): Promise<ServiceResponse> => {
          const body: unknown = await response.json();
          return { status: response.status, body };
        },
        catch: (cause) => failed(transport, cause),
      });

const getOnce = async (
  transport: HttpTransport,
  path: string,
): Promise<Result<ServiceResponse, ServiceRequestFailedError>> =>
  Result.gen(async function* () {
    const response = yield* Result.await(fetchOnce(transport, path));
    return readBody(transport, response);
  });

const transportsOf = (transport: ServiceTransport): ReadonlyArray<HttpTransport> =>
  transport.type === "http" ? [transport] : transport.transports;

export const getFromService = async (
  transport: ServiceTransport,
  path: string,
): Promise<Result<ServiceResponse, ServiceRequestsFailedError>> => {
  const failures: Array<ServiceRequestFailedError> = [];
  for (const one of transportsOf(transport)) {
    const answer = await getOnce(one, path);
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
