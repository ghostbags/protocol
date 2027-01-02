import { Result } from "better-result";
import { globalFetch } from "../shell/defaults.ts";
import type { HttpTransport, ServiceTransport } from "../transports/types.ts";
import type { ServiceFailure, ServiceResponse } from "./get-from-service.ts";

const FIRST_SERVER_ERROR = 500;

const serviceUrl = (base: string, path: string): string =>
  new URL(path.replace(/^\//, ""), base.endsWith("/") ? base : `${base}/`).toString();

const postOnce = async (
  transport: HttpTransport,
  path: string,
  body: string,
): Promise<Result<ServiceResponse, ServiceFailure>> =>
  Result.gen(async function* () {
    const response = yield* Result.await(
      Result.tryPromise({
        try: () =>
          (transport.fetch ?? globalFetch)(serviceUrl(transport.url, path), {
            method: "POST",
            headers: { accept: "application/json", "content-type": "application/json" },
            body,
          }),
        catch: (cause): ServiceFailure => ({ url: transport.url, cause }),
      }),
    );
    if (response.status >= FIRST_SERVER_ERROR) {
      return Result.err({ url: transport.url, cause: `The service answered ${response.status}.` });
    }
    return Result.tryPromise({
      try: async (): Promise<ServiceResponse> => {
        const parsed: unknown = await response.json();
        return { status: response.status, body: parsed };
      },
      catch: (cause): ServiceFailure => ({ url: transport.url, cause }),
    });
  });

const transportsOf = (transport: ServiceTransport): ReadonlyArray<HttpTransport> =>
  transport.type === "http" ? [transport] : transport.transports;

export const postToService = async (
  transport: ServiceTransport,
  path: string,
  body: string,
): Promise<Result<ServiceResponse, ReadonlyArray<ServiceFailure>>> => {
  const failures: Array<ServiceFailure> = [];
  for (const one of transportsOf(transport)) {
    const answer = await postOnce(one, path, body);
    if (answer.isOk()) {
      return Result.ok(answer.value);
    }
    failures.push(answer.error);
  }
  return Result.err(failures);
};
