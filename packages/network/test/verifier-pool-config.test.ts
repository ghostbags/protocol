import { describe, expect, it } from "vite-plus/test";
import { loadVerifierPoolConfig } from "../src/index.ts";

const POOL = "0x5eeD0000000000000000000000000000000000B1";

describe("loadVerifierPoolConfig", () => {
  it("is off when no pool is set", () => {
    expect(loadVerifierPoolConfig({}).unwrap()).toBeUndefined();
  });

  it("reads the pool, its first block and the defaults", () => {
    expect(
      loadVerifierPoolConfig({
        VERIFIER_POOL_ADDRESS: POOL.toLowerCase(),
        VERIFIER_POOL_FROM_BLOCK: "50420989",
      }).unwrap(),
    ).toEqual({
      pool: { address: POOL, fromBlock: 50_420_989n },
      logRange: 100,
      pollMs: 2000,
      commitBatch: 16,
      landTimeoutMs: 60_000,
    });
  });

  it("reads the log range, the poll time, the batch size and the land timeout", () => {
    expect(
      loadVerifierPoolConfig({
        VERIFIER_POOL_ADDRESS: POOL,
        VERIFIER_POOL_FROM_BLOCK: "0",
        VERIFIER_LOG_RANGE: "50",
        VERIFIER_POLL_MS: "250",
        VERIFIER_COMMIT_BATCH: "4",
        VERIFIER_LAND_TIMEOUT_MS: "5000",
      }).unwrap(),
    ).toMatchObject({ logRange: 50, pollMs: 250, commitBatch: 4, landTimeoutMs: 5000 });
  });

  it.each([
    ["only the address", { VERIFIER_POOL_ADDRESS: POOL }, "VERIFIER_POOL_FROM_BLOCK"],
    ["only the first block", { VERIFIER_POOL_FROM_BLOCK: "1" }, "VERIFIER_POOL_ADDRESS"],
    [
      "a batch of 0",
      { VERIFIER_POOL_ADDRESS: POOL, VERIFIER_POOL_FROM_BLOCK: "1", VERIFIER_COMMIT_BATCH: "0" },
      "VERIFIER_COMMIT_BATCH",
    ],
    [
      "a batch above 64",
      { VERIFIER_POOL_ADDRESS: POOL, VERIFIER_POOL_FROM_BLOCK: "1", VERIFIER_COMMIT_BATCH: "65" },
      "VERIFIER_COMMIT_BATCH",
    ],
  ] as const)("refuses %s", (_name, env, variable) => {
    const config = loadVerifierPoolConfig(env);

    expect(config.isErr() && config.error.variable).toBe(variable);
  });
});
