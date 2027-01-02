import { Result } from "better-result";
import { globalFetch } from "../shell/defaults.ts";
import type { HttpTransport, ServiceTransport } from "../transports/types.ts";

export type ServiceResponse = {
  readonly status: number;
  readonly body: unknown;
};

export type ServiceFailure = {
  readonly url: string;
  readonly cause: unknown;
};

const FIRST_SERVER_ERROR = 500;

const serviceUrl = (base: string, path: string): string =>
  new URL(path.replace(/^\//, ""), base.endsWith("/") ? base : `${base}/`).toString();

const fetchOnce = (
  transport: HttpTransport,
  path: string,
): Promise<Result<Response, ServiceFailure>> =>
  Result.tryPromise({
    try: () =>
      (transport.fetch ?? globalFetch)(serviceUrl(transport.url, path), {
        headers: { accept: "application/json" },
      }),
    catch: (cause) => ({ url: transport.url, cause }),
  });

const readBody = (
  transport: HttpTransport,
  response: Readonly<Pick<Response, "status" | "json">>,
): Promise<Result<ServiceResponse, ServiceFailure>> =>
  response.status >= FIRST_SERVER_ERROR
    ? Promise.resolve(
        Result.err({ url: transport.url, cause: `The service answered ${response.status}.` }),
      )
    : Result.tryPromise({
        try: async (): Promise<ServiceResponse> => {
          const body: unknown = await response.json();
          return { status: response.status, body };
        },
        catch: (cause) => ({ url: transport.url, cause }),
      });

const getOnce = async (
  transport: HttpTransport,
  path: string,
): Promise<Result<ServiceResponse, ServiceFailure>> =>
  Result.gen(async function* () {
    const response = yield* Result.await(fetchOnce(transport, path));
    return readBody(transport, response);
  });

const transportsOf = (transport: ServiceTransport): ReadonlyArray<HttpTransport> =>
  transport.type === "http" ? [transport] : transport.transports;

export const getFromService = async (
  transport: ServiceTransport,
  path: string,
): Promise<Result<ServiceResponse, ReadonlyArray<ServiceFailure>>> => {
  const failures: Array<ServiceFailure> = [];
  for (const one of transportsOf(transport)) {
    const answer = await getOnce(one, path);
    if (answer.isOk()) {
      return Result.ok(answer.value);
    }
    failures.push(answer.error);
  }
  return Result.err(failures);
};
