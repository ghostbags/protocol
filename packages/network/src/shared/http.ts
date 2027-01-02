import type { AddressInfo } from "node:net";
import { createAdaptorServer } from "@hono/node-server";
import { Result, TaggedError } from "better-result";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { readOptionalString, readPort } from "./env.ts";
import type { Env, EnvError } from "./env.ts";

export type ListenConfig = {
  readonly hostname: string;
  readonly port: number;
};

export const DEFAULT_HOSTNAME = "127.0.0.1";

export const readListenConfig = (env: Env): Result<ListenConfig, EnvError> =>
  readPort(env, "PORT").map((port) => ({
    hostname: readOptionalString(env, "HOST", DEFAULT_HOSTNAME),
    port,
  }));

export type ErrorBody = {
  readonly error: string;
  readonly message: string;
};

const NOT_FOUND: ErrorBody = { error: "NotFound", message: "There is no such route." };
const INTERNAL: ErrorBody = { error: "Internal", message: "The service had an internal error." };

const TOO_LARGE: ErrorBody = {
  error: "TooLarge",
  message: "The body is larger than a node takes.",
};

export const limitBody = (maxSize: number) =>
  bodyLimit({ maxSize, onError: (c) => c.json(TOO_LARGE, 413) });

export const createServiceApp = (): Hono =>
  new Hono()
    .notFound((c) => c.json(NOT_FOUND, 404))
    .onError((error, c) => {
      console.error(`${error.name}: ${error.message}`);
      return c.json(INTERNAL, 500);
    });

export class ListenError extends TaggedError("ListenError")<{
  port: number;
  message: string;
  cause: unknown;
}> {}

export type RunningService = {
  readonly port: number;
  readonly close: () => Promise<void>;
};

type FetchApp = Readonly<Pick<Hono, "fetch">>;

const boundPort = (address: string | Readonly<AddressInfo> | null, fallback: number): number =>
  typeof address === "object" && address !== null ? address.port : fallback;

export const serveApp = (
  app: FetchApp,
  listen: ListenConfig,
): Promise<Result<RunningService, ListenError>> =>
  new Promise((resolve) => {
    const server = createAdaptorServer({ fetch: app.fetch });
    const close = (): Promise<void> =>
      new Promise((done) => {
        server.close(() => done());
        if ("closeAllConnections" in server) {
          server.closeAllConnections();
        }
      });
    server.once("error", (cause) =>
      resolve(
        Result.err(
          new ListenError({
            port: listen.port,
            message: `The service cannot listen on port ${listen.port}.`,
            cause,
          }),
        ),
      ),
    );
    server.once("listening", () =>
      resolve(Result.ok({ port: boundPort(server.address(), listen.port), close })),
    );
    server.listen(listen.port, listen.hostname);
  });
