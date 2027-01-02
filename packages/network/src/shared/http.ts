import type { Result } from "better-result";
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
