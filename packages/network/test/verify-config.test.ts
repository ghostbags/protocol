import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { Result } from "better-result";
import { afterAll, describe, expect, it } from "vite-plus/test";
import { loadVerifyConfig, startVerifier } from "../src/index.ts";
import { TEST_NODES, verifierEnv } from "./committee-keys.ts";

const SCRATCH = join(import.meta.dirname, "..", ".vitest", "verify-config");

afterAll(async () => {
  await rm(SCRATCH, { recursive: true, force: true });
});

describe("loadVerifyConfig", () => {
  it("has defaults for the Network fee, the proof size, the rate limit and the wait", () => {
    expect(loadVerifyConfig({}).unwrap()).toEqual({
      pool: undefined,
      networkFee: 2000n,
      maxProofBytes: 262_144,
      rateLimit: 20,
      rateWindowMs: 60_000,
      waitMs: 10_000,
    });
  });

  it("reads the Pool with its Indexer and the limits", () => {
    const config = loadVerifyConfig({
      VERIFIER_POOL_ADDRESS: "0x2c24581f5c9926248d0d4b3c82d5962512077b52",
      VERIFIER_INDEXER_URL: "http://127.0.0.1:20205",
      VERIFIER_NETWORK_FEE: "3000",
      VERIFIER_MAX_PROOF_BYTES: "300000",
      VERIFIER_RATE_LIMIT: "5",
      VERIFIER_RATE_WINDOW_MS: "1000",
      VERIFIER_VERIFY_WAIT_MS: "0",
    }).unwrap();
    expect(config.pool).toEqual({
      address: "0x2C24581F5C9926248D0D4b3C82d5962512077B52",
      indexerUrl: "http://127.0.0.1:20205",
    });
    expect([config.networkFee, config.maxProofBytes, config.rateLimit]).toEqual([
      3000n,
      300_000,
      5,
    ]);
    expect([config.rateWindowMs, config.waitMs]).toEqual([1000, 0]);
  });

  it("needs an Indexer URL with a Pool", () => {
    const config = loadVerifyConfig({
      VERIFIER_POOL_ADDRESS: "0x2c24581f5c9926248d0d4b3c82d5962512077b52",
    });
    expect(Result.isError(config) && config.error.variable).toBe("VERIFIER_INDEXER_URL");
  });

  it("refuses a Pool that is not an address and a rate limit of 0", () => {
    const pool = loadVerifyConfig({ VERIFIER_POOL_ADDRESS: "pool" });
    expect(Result.isError(pool) && pool.error.variable).toBe("VERIFIER_POOL_ADDRESS");
    const rate = loadVerifyConfig({ VERIFIER_RATE_LIMIT: "0" });
    expect(Result.isError(rate) && rate.error.variable).toBe("VERIFIER_RATE_LIMIT");
  });
});

describe("a verifier node without a Pool", () => {
  it("answers POST /verify with NotConfigured", async () => {
    await mkdir(SCRATCH, { recursive: true });
    const folder = await mkdtemp(join(SCRATCH, "node-"));
    const node = TEST_NODES[0];
    const started = (
      await startVerifier(verifierEnv(node, { VERIFIER_NONCE_FILE: join(folder, "nonce.json") }))
    ).unwrap();
    const response = await fetch(`http://127.0.0.1:${started.port}/verify`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    const body: unknown = await response.json();
    await started.close();
    expect(response.status).toBe(503);
    expect(body).toMatchObject({ error: "NotConfigured" });
  });

  it("does not start when it cannot read the chain id of its Pool", async () => {
    await mkdir(SCRATCH, { recursive: true });
    const folder = await mkdtemp(join(SCRATCH, "node-"));
    const started = await startVerifier(
      verifierEnv(TEST_NODES[0], {
        VERIFIER_NONCE_FILE: join(folder, "nonce.json"),
        VERIFIER_POOL_ADDRESS: "0x2c24581f5c9926248d0d4b3c82d5962512077b52",
        VERIFIER_INDEXER_URL: "http://127.0.0.1:9",
        RPC_URL: "http://127.0.0.1:9",
      }),
    );
    expect(Result.isError(started) && started.error._tag).toBe("ChainReadError");
  });
});
