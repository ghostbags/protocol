import { Result } from "better-result";
import type { GhostClientData } from "../client/create-ghost-client.ts";
import { ServiceNotConfiguredError } from "../errors/service-not-configured-error.ts";
import type { ServiceTransport } from "../transports/types.ts";

export const indexerOf = (
  client: GhostClientData,
): Result<ServiceTransport, ServiceNotConfiguredError> =>
  client.indexer === undefined
    ? Result.err(
        new ServiceNotConfiguredError({
          service: "indexer",
          message: "The client has no indexer. Pass indexer: http(url) to createGhostClient.",
        }),
      )
    : Result.ok(client.indexer);
