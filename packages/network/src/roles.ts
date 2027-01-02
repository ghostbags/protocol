import { Result, TaggedError } from "better-result";
import type { Env } from "./shared/env.ts";
import type { RunningService } from "./shared/http.ts";
import type { ArchiveStartError } from "./archive/start.ts";
import { startArchive } from "./archive/start.ts";
import type { IndexerStartError } from "./indexer/start.ts";
import { startIndexer } from "./indexer/start.ts";
import type { MonitorStartError } from "./monitor/start.ts";
import { startMonitor } from "./monitor/start.ts";
import type { RelayerStartError } from "./relayer/start.ts";
import { startRelayer } from "./relayer/start.ts";
import type { ScreenerStartError } from "./screener/start.ts";
import { startScreener } from "./screener/start.ts";
import type { PoolVerifierStartError } from "./verifier/start-pool.ts";
import { startPoolVerifier } from "./verifier/start-pool.ts";

export type ServiceStartError =
  | ArchiveStartError
  | IndexerStartError
  | MonitorStartError
  | RelayerStartError
  | ScreenerStartError
  | PoolVerifierStartError;

export type RoleStart = (env: Env) => Promise<Result<RunningService, ServiceStartError>>;

export type RoleRegistry = Readonly<Record<string, RoleStart>>;

export const ROLES = {
  archive: (env) => startArchive(env),
  indexer: (env) => startIndexer(env),
  monitor: (env) => startMonitor(env),
  relayer: (env) => startRelayer(env),
  screener: (env) => startScreener(env),
  verifier: (env) => startPoolVerifier(env),
} as const satisfies RoleRegistry;

export const ROLE_ENV = "ROLE";

export type RunningRole = {
  readonly role: string;
  readonly service: RunningService;
};

export class RoleMissingError extends TaggedError("RoleMissingError")<{
  roles: ReadonlyArray<string>;
  message: string;
}> {}

export class UnknownRoleError extends TaggedError("UnknownRoleError")<{
  role: string;
  roles: ReadonlyArray<string>;
  message: string;
}> {}

export class RoleStartError extends TaggedError("RoleStartError")<{
  role: string;
  cause: ServiceStartError;
  message: string;
}> {}

export type StartRoleError = RoleMissingError | UnknownRoleError | RoleStartError;

export const roleNames = (roles: RoleRegistry): ReadonlyArray<string> =>
  Object.keys(roles).toSorted();

const findRole = (
  env: Env,
  roles: RoleRegistry,
): Result<
  { readonly role: string; readonly start: RoleStart },
  RoleMissingError | UnknownRoleError
> => {
  const names = roleNames(roles);
  const choices = names.join(", ");
  const role = env[ROLE_ENV];
  if (role === undefined || role === "") {
    return Result.err(
      new RoleMissingError({
        roles: names,
        message: `Set the environment variable ${ROLE_ENV} to one of: ${choices}.`,
      }),
    );
  }
  const start = Object.hasOwn(roles, role) ? roles[role] : undefined;
  return start === undefined
    ? Result.err(
        new UnknownRoleError({
          role,
          roles: names,
          message: `The role "${role}" is unknown. Set ${ROLE_ENV} to one of: ${choices}.`,
        }),
      )
    : Result.ok({ role, start });
};

const startFound = async (
  role: string,
  start: RoleStart,
  env: Env,
): Promise<Result<RunningRole, RoleStartError>> =>
  (await start(env))
    .map((service) => ({ role, service }))
    .mapError((cause) => new RoleStartError({ role, cause, message: `${role}: ${cause.message}` }));

export const startRole = (
  env: Env,
  roles: RoleRegistry = ROLES,
): Promise<Result<RunningRole, StartRoleError>> =>
  findRole(env, roles).andThenAsync(({ role, start }) => startFound(role, start, env));
