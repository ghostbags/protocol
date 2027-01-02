import { describe, expect, it } from "vite-plus/test";
import { loadArchiveConfig } from "../src/index.ts";
import type { Env } from "../src/index.ts";
import { committeeEnvValue } from "./committee-keys.ts";

const baseEnv = (overrides: Env = {}): Env => ({
  ARCHIVE_COMMITTEE_PUBLIC_KEYS: committeeEnvValue(),
  ARCHIVE_COPY_1_DIR: "/data/proofs",
  ARCHIVE_COPY_2_S3_URL: "https://storage.example/proofs",
  ARCHIVE_COPY_2_S3_REGION: "auto",
  ARCHIVE_COPY_2_S3_ACCESS_KEY_ID: "access",
  ARCHIVE_COPY_2_S3_SECRET_ACCESS_KEY: "secret",
  ARCHIVE_COPY_2_PUBLIC_URL: "https://proofs.example",
  PORT: "8080",
  ...overrides,
});

const failedVariable = (env: Env): string => {
  const config = loadArchiveConfig(env);
  return config.isErr() ? config.error.variable : expect.fail("the config loaded");
};

describe("the archive config", () => {
  it("reads a directory copy and an S3 copy with the default limits", () => {
    const config = loadArchiveConfig(baseEnv());

    expect(config.isOk() ? config.value : expect.fail(config.error.message)).toMatchObject({
      copies: [
        { location: { status: "directory", directory: "/data/proofs" }, publicUrl: undefined },
        {
          location: {
            status: "s3",
            url: "https://storage.example/proofs",
            region: "auto",
            accessKeyId: "access",
            secretAccessKey: "secret",
          },
          publicUrl: "https://proofs.example",
        },
      ],
      maxProofBytes: 262_144,
      s3TimeoutMs: 10_000,
      http: { hostname: "127.0.0.1", port: 8080 },
    });
  });

  it("reads 2 directory copies", () => {
    const config = loadArchiveConfig({
      ARCHIVE_COMMITTEE_PUBLIC_KEYS: committeeEnvValue(),
      ARCHIVE_COPY_1_DIR: "/a",
      ARCHIVE_COPY_2_DIR: "/b",
      ARCHIVE_MAX_PROOF_BYTES: "1000",
      ARCHIVE_S3_TIMEOUT_MS: "500",
      PORT: "0",
    });

    expect(config.isOk() ? config.value : expect.fail(config.error.message)).toMatchObject({
      copies: [{ location: { directory: "/a" } }, { location: { directory: "/b" } }],
      maxProofBytes: 1000,
      s3TimeoutMs: 500,
    });
  });

  it.each([
    ["no location", { ARCHIVE_COPY_1_DIR: undefined }, "ARCHIVE_COPY_1_DIR"],
    ["2 locations", { ARCHIVE_COPY_2_DIR: "/b" }, "ARCHIVE_COPY_2_DIR"],
    ["no region", { ARCHIVE_COPY_2_S3_REGION: "" }, "ARCHIVE_COPY_2_S3_REGION"],
    [
      "no secret",
      { ARCHIVE_COPY_2_S3_SECRET_ACCESS_KEY: undefined },
      "ARCHIVE_COPY_2_S3_SECRET_ACCESS_KEY",
    ],
    ["a bad S3 URL", { ARCHIVE_COPY_2_S3_URL: "s3://proofs" }, "ARCHIVE_COPY_2_S3_URL"],
    [
      "a bad public URL",
      { ARCHIVE_COPY_2_PUBLIC_URL: "proofs.example" },
      "ARCHIVE_COPY_2_PUBLIC_URL",
    ],
    ["no committee", { ARCHIVE_COMMITTEE_PUBLIC_KEYS: undefined }, "ARCHIVE_COMMITTEE_PUBLIC_KEYS"],
    [
      "2 committee keys",
      { ARCHIVE_COMMITTEE_PUBLIC_KEYS: committeeEnvValue().split(",").slice(1).join(",") },
      "ARCHIVE_COMMITTEE_PUBLIC_KEYS",
    ],
    ["a proof limit of 0", { ARCHIVE_MAX_PROOF_BYTES: "0" }, "ARCHIVE_MAX_PROOF_BYTES"],
    ["no port", { PORT: undefined }, "PORT"],
  ] as const)("refuses %s", (_, overrides, variable) => {
    expect(failedVariable(baseEnv(overrides))).toBe(variable);
  });

  it("does not show the S3 secret in an error message", () => {
    const config = loadArchiveConfig(baseEnv({ ARCHIVE_COPY_2_S3_URL: "bad secret" }));

    expect(config.isErr() ? config.error.message : expect.fail("loaded")).not.toContain("secret");
  });
});
