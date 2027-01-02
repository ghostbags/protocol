import type { HttpBindings } from "@hono/node-server";
import { Result } from "better-result";
import { EnvVarInvalidError, readOptionalString } from "./env.ts";
import type { Env } from "./env.ts";

export const CLIENT_IP_ENV = "CLIENT_IP_HEADER";

export type ClientIpSource =
  | { readonly status: "socket" }
  | { readonly status: "header"; readonly header: string };

const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;

export const readClientIpSource = (env: Env): Result<ClientIpSource, EnvVarInvalidError> => {
  const header = readOptionalString(env, CLIENT_IP_ENV, "");
  if (header === "") {
    return Result.ok({ status: "socket" });
  }
  return HEADER_NAME.test(header)
    ? Result.ok({ status: "header", header: header.toLowerCase() })
    : Result.err(
        new EnvVarInvalidError({
          variable: CLIENT_IP_ENV,
          expected: "an HTTP header name",
          message: `The environment variable ${CLIENT_IP_ENV} must be an HTTP header name.`,
        }),
      );
};

export const lastListedAddress = (value: string | undefined): string | undefined =>
  value
    ?.split(",")
    .map((item) => item.trim())
    .findLast((item) => item !== "");

export type ClientRequest = {
  readonly req: { readonly header: (name: string) => string | undefined };
  readonly env: unknown;
};

const isNodeBindings = (env: unknown): env is Readonly<HttpBindings> =>
  typeof env === "object" && env !== null && "incoming" in env;

const socketAddress = (c: ClientRequest): string | undefined =>
  isNodeBindings(c.env) ? c.env.incoming.socket.remoteAddress : undefined;

export const clientIp = (source: ClientIpSource, c: ClientRequest): string | undefined => {
  switch (source.status) {
    case "socket":
      return socketAddress(c);
    case "header":
      return lastListedAddress(c.req.header(source.header)) ?? socketAddress(c);
    default: {
      const unreachable: never = source;
      return unreachable;
    }
  }
};
