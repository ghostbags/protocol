import { describe, expect, it } from "vite-plus/test";
import { loadIndexerConfig } from "../src/index.ts";

const DIRECTORY = "0x5FbDB2315678afecb367f032d93F642f64180aa3";

const indexerEnv = (overrides: Readonly<Record<string, string | undefined>> = {}) => ({
  RPC_URL: "https://rpc.example/v1",
  PORT: "20150",
  INDEXER_DIRECTORY_ADDRESS: DIRECTORY,
  INDEXER_DIRECTORY_FROM_BLOCK: "50420000",
  ...overrides,
});

const errorOf = (env: Readonly<Record<string, string | undefined>>) => {
  const result = loadIndexerConfig(env);
  return result.isErr() ? result.error : expect.fail("The config loaded, but it must fail.");
};

describe("loadIndexerConfig", () => {
  it("reads the RPC, the directory, its first block and the port from the environment", () => {
    const result = loadIndexerConfig(indexerEnv());

    expect(result.isOk() && result.value).toStrictEqual({
      rpcUrl: "https://rpc.example/v1",
      directory: { address: DIRECTORY, fromBlock: 50_420_000n },
      logRange: 100,
      pollIntervalMs: 2000,
      http: { hostname: "127.0.0.1", port: 20_150 },
    });
  });

  it("reads the log range and the poll interval when they are set", () => {
    const result = loadIndexerConfig(
      indexerEnv({ INDEXER_LOG_RANGE: "1000", INDEXER_POLL_MS: "250", HOST: "0.0.0.0" }),
    );

    expect(result.isOk() && result.value).toMatchObject({
      logRange: 1000,
      pollIntervalMs: 250,
      http: { hostname: "0.0.0.0" },
    });
  });

  it("accepts a lower-case directory address and keeps its checksum form", () => {
    const result = loadIndexerConfig(
      indexerEnv({ INDEXER_DIRECTORY_ADDRESS: DIRECTORY.toLowerCase() }),
    );

    expect(result.isOk() && result.value.directory.address).toBe(DIRECTORY);
  });

  it.each([
    ["INDEXER_DIRECTORY_ADDRESS", "0x1234"],
    ["INDEXER_DIRECTORY_ADDRESS", "0x5FbDB2315678afecb367f032d93F642f64180AA3"],
    ["INDEXER_DIRECTORY_FROM_BLOCK", "-1"],
    ["INDEXER_LOG_RANGE", "0"],
    ["INDEXER_POLL_MS", "600001"],
    ["RPC_URL", "ws://rpc.example"],
  ])("refuses %s=%s and names the variable", (variable, value) => {
    expect(errorOf(indexerEnv({ [variable]: value }))).toMatchObject({
      _tag: "EnvVarInvalidError",
      variable,
    });
  });

  it.each(["RPC_URL", "PORT", "INDEXER_DIRECTORY_ADDRESS", "INDEXER_DIRECTORY_FROM_BLOCK"])(
    "needs %s",
    (variable) => {
      expect(errorOf(indexerEnv({ [variable]: undefined }))).toMatchObject({
        _tag: "EnvVarMissingError",
        variable,
      });
    },
  );

  it("never puts a value in the error message", () => {
    const secret = "https://user:secret-token@rpc.example";
    const error = errorOf(indexerEnv({ RPC_URL: secret, INDEXER_LOG_RANGE: "x" }));

    expect(error.message).not.toContain("secret-token");
  });
});
