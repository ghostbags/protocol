import { Result } from "better-result";
import type { GhostClientData } from "../client/create-ghost-client.ts";
import { ServiceNotConfiguredError } from "../errors/service-not-configured-error.ts";
import type { ServiceTransport } from "../transports/types.ts";

export const verifiersOf = (
  client: GhostClientData,
): Result<ServiceTransport, ServiceNotConfiguredError> =>
  client.verifiers === undefined
    ? Result.err(
        new ServiceNotConfiguredError({
          service: "verifiers",
          message:
            "The client has no verifier nodes. Pass verifiers: fallback([http(node1), http(node2), http(node3)]) to createGhostClient.",
        }),
      )
    : Result.ok(client.verifiers);
