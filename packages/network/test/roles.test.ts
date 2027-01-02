import { Result } from "better-result";
import { afterEach, describe, expect, it } from "vite-plus/test";
import type { Env, RoleStart, RunningService } from "../src/index.ts";
import { EnvVarMissingError, ROLES, roleNames, startRole } from "../src/index.ts";

const running: Array<RunningService> = [];

afterEach(async () => {
  await Promise.all(running.splice(0).map((service) => service.close()));
});

const fakeService = (port: number): RunningService => ({ port, close: () => Promise.resolve() });

const fakeRoles = (
  record: (env: Env) => void = () => undefined,
): Readonly<Record<string, RoleStart>> => ({
  alpha: (env) => {
    record(env);
    return Promise.resolve(Result.ok(fakeService(1)));
  },
  beta: () =>
    Promise.resolve(
      Result.err(
        new EnvVarMissingError({
          variable: "BETA_KEY",
          message: "Set the environment variable BETA_KEY.",
        }),
      ),
    ),
});

describe("the role registry", () => {
  it("has the services of the image in name order", () => {
    const names = ["archive", "indexer", "monitor", "relayer", "screener", "verifier"];
    expect(roleNames(ROLES)).toStrictEqual(names);
    expect(Object.keys(ROLES)).toStrictEqual(names);
  });
});

describe("startRole", () => {
  it("starts the service that ROLE names with the whole environment", async () => {
    const seen: Array<Env> = [];
    const env = { ROLE: "alpha", OTHER: "x" };

    const started = await startRole(
      env,
      fakeRoles((given) => seen.push(given)),
    );

    expect(started.isOk() && started.value.role).toBe("alpha");
    expect(started.isOk() && started.value.service.port).toBe(1);
    expect(seen).toStrictEqual([env]);
  });

  it("refuses a missing ROLE and names the roles", async () => {
    const started = await startRole({}, fakeRoles());

    expect(started.isErr() && started.error._tag).toBe("RoleMissingError");
    expect(started.isErr() && started.error.message).toBe(
      "Set the environment variable ROLE to one of: alpha, beta.",
    );
  });

  it("refuses an unknown ROLE and names the roles", async () => {
    const started = await startRole({ ROLE: "gamma" }, fakeRoles());

    expect(started.isErr() && started.error._tag).toBe("UnknownRoleError");
    expect(started.isErr() && started.error.message).toBe(
      'The role "gamma" is unknown. Set ROLE to one of: alpha, beta.',
    );
  });

  it("does not take a role from the object prototype", async () => {
    const started = await startRole({ ROLE: "toString" }, fakeRoles());

    expect(started.isErr() && started.error._tag).toBe("UnknownRoleError");
  });

  it("gives the start error of the service with the role in the message", async () => {
    const started = await startRole({ ROLE: "beta" }, fakeRoles());

    expect(started.isErr() && started.error._tag).toBe("RoleStartError");
    expect(started.isErr() && started.error.message).toBe(
      "beta: Set the environment variable BETA_KEY.",
    );
  });

  it("starts the real indexer for ROLE=indexer", async () => {
    const started = await startRole({
      ROLE: "indexer",
      RPC_URL: "http://127.0.0.1:1",
      PORT: "0",
      INDEXER_DIRECTORY_ADDRESS: "0x5FbDB2315678afecb367f032d93F642f64180aa3",
      INDEXER_DIRECTORY_FROM_BLOCK: "1",
      INDEXER_POLL_MS: "60000",
    });
    if (started.isErr()) {
      return expect.fail(started.error.message);
    }
    running.push(started.value.service);

    const response = await fetch(`http://127.0.0.1:${started.value.service.port}/health`);

    expect(await response.json()).toMatchObject({ service: "indexer" });
    return undefined;
  });
});
