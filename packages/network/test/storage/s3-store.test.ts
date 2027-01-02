import { keccak256, bytesToHex } from "viem";
import { describe, expect, it } from "vite-plus/test";
import { PROOF_CACHE_CONTROL, proofKey, s3Store } from "../../src/index.ts";
import type { S3StoreConfig } from "../../src/index.ts";
import { testProof } from "../archive-uploads.ts";
import { describeProofStore } from "../proof-store-contract.ts";

const TEST_ENV = {
  url: "ARCHIVE_TEST_S3_URL",
  region: "ARCHIVE_TEST_S3_REGION",
  accessKeyId: "ARCHIVE_TEST_S3_ACCESS_KEY_ID",
  secretAccessKey: "ARCHIVE_TEST_S3_SECRET_ACCESS_KEY",
  publicUrl: "ARCHIVE_TEST_S3_PUBLIC_URL",
} as const;

const setting = (name: string): string =>
  process.env[name] ?? expect.fail(`Set ${name} for the S3 store test.`);

const config = (): S3StoreConfig => ({
  url: setting(TEST_ENV.url),
  region: setting(TEST_ENV.region),
  accessKeyId: setting(TEST_ENV.accessKeyId),
  secretAccessKey: setting(TEST_ENV.secretAccessKey),
  timeoutMs: 10_000,
});

describeProofStore("S3", () => Promise.resolve(s3Store(config())));

describe("a public S3 bucket", () => {
  it("serves a stored proof to anyone at the same key, with a long cache time", async () => {
    const proof = testProof(21);
    const proofHash = keccak256(proof);
    const put = await s3Store(config()).put(proofHash, proof);
    expect(put.isOk()).toBe(true);

    const response = await fetch(`${setting(TEST_ENV.publicUrl)}/${proofKey(proofHash)}`);

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe(PROOF_CACHE_CONTROL);
    expect(keccak256(bytesToHex(new Uint8Array(await response.arrayBuffer())))).toBe(proofHash);
  });

  it("refuses an unsigned write", async () => {
    const proof = testProof(22);

    const response = await fetch(`${setting(TEST_ENV.publicUrl)}/${proofKey(keccak256(proof))}`, {
      method: "PUT",
      body: new Uint8Array(proof),
    });

    expect(response.status).toBe(403);
  });
});
