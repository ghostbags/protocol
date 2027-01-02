import type { Result } from "better-result";
import type { Env } from "../shared/env.ts";
import type { ListenError, RunningService } from "../shared/http.ts";
import { serveApp } from "../shared/http.ts";
import { createArchiveApp } from "./app.ts";
import type { ArchiveConfigError, CopyConfig } from "./config.ts";
import { loadArchiveConfig } from "./config.ts";
import { directoryStore } from "./directory-store.ts";
import { s3Store } from "./s3-store.ts";
import type { ProofStore } from "./store.ts";

export type ArchiveStartError = ArchiveConfigError | ListenError;

const openStore = (copy: CopyConfig, s3TimeoutMs: number): ProofStore => {
  const { location } = copy;
  switch (location.kind) {
    case "directory":
      return directoryStore(location.directory);
    case "s3":
      return s3Store({ ...location, timeoutMs: s3TimeoutMs });
    default: {
      const unreachable: never = location;
      return unreachable;
    }
  }
};

export const startArchive = (env: Env): Promise<Result<RunningService, ArchiveStartError>> =>
  loadArchiveConfig(env).andThenAsync((config) =>
    serveApp(
      createArchiveApp({
        copies: config.copies.map((copy) => openStore(copy, config.s3TimeoutMs)),
        publicUrls: config.copies.map((copy) => copy.publicUrl),
        committee: config.committee,
        maxProofBytes: config.maxProofBytes,
      }),
      config.http,
    ),
  );
