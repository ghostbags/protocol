import { readFileSync } from "node:fs";
import { parseBundleCommitmentVectors } from "@ghostbags/crypto";
import type { BundleCommitmentVector } from "@ghostbags/crypto";
import type { Hex } from "viem";
import { describe, expect, it } from "vite-plus/test";
import { addBundleLogs, bundleCount, createIndexerApp, EMPTY_BUNDLE_INDEX } from "../src/index.ts";
import type { BundleIndex, BundleRegisteredLog } from "../src/index.ts";

const vectors = parseBundleCommitmentVectors(
  readFileSync(new URL("../../../vectors/bundle-commitments.json", import.meta.url), "utf8"),
).match({
  ok: (parsed) => parsed,
  err: (error) => expect.fail(error.message),
});

const vectorAt = (index: number): BundleCommitmentVector =>
  vectors[index] ?? expect.fail(`no bundle commitment vector ${index}`);

const TX_HASH: Hex = `0x${"ab".repeat(32)}`;

const logOf = (vector: BundleCommitmentVector, blockNumber: bigint): BundleRegisteredLog => ({
  commitment: vector.commitment,
  keyBundle: vector.keyBundle,
  blockNumber,
  transactionHash: TX_HASH,
});

const appWith = (bundles: BundleIndex, directoryBlock?: bigint) =>
  createIndexerApp({
    bundles: () => bundles,
    directoryBlock: () => directoryBlock,
    notes: () => undefined,
    poolBlock: () => undefined,
  });

const NON_CANONICAL_OWNER_WORD = "ffffffff";

const withNonCanonicalOwner = (keyBundle: Hex): Hex =>
  `0x01${NON_CANONICAL_OWNER_WORD}${keyBundle.slice(4 + NON_CANONICAL_OWNER_WORD.length)}`;

describe("GET /bundle/{ghostAddress}", () => {
  it("serves a registered bundle with its commitment and block", async () => {
    const vector = vectorAt(0);
    const app = appWith(addBundleLogs(EMPTY_BUNDLE_INDEX, [logOf(vector, 7n)]));

    const response = await app.request(`/bundle/${vector.ghostAddress}`);

    expect(response.status).toBe(200);
    expect(await response.json()).toStrictEqual({
      ghostAddress: vector.ghostAddress,
      keyBundle: vector.keyBundle,
      commitment: vector.commitment,
      blockNumber: "7",
      transactionHash: TX_HASH,
    });
  });

  it("accepts an upper-case address and answers with the lower-case address", async () => {
    const vector = vectorAt(1);
    const app = appWith(addBundleLogs(EMPTY_BUNDLE_INDEX, [logOf(vector, 3n)]));

    const response = await app.request(`/bundle/${vector.ghostAddress.toUpperCase()}`);

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ghostAddress: vector.ghostAddress });
  });

  it("keeps each bundle of a batch and of later batches", async () => {
    const first = addBundleLogs(EMPTY_BUNDLE_INDEX, [
      logOf(vectorAt(0), 1n),
      logOf(vectorAt(1), 1n),
    ]);
    const app = appWith(addBundleLogs(first, [logOf(vectorAt(2), 2n)]));

    const statuses = await Promise.all(
      [0, 1, 2].map(
        async (index) => (await app.request(`/bundle/${vectorAt(index).ghostAddress}`)).status,
      ),
    );

    expect(statuses).toStrictEqual([200, 200, 200]);
  });

  it("does not change the index that it adds to", async () => {
    addBundleLogs(EMPTY_BUNDLE_INDEX, [logOf(vectorAt(0), 1n)]);

    const response = await appWith(EMPTY_BUNDLE_INDEX).request(
      `/bundle/${vectorAt(0).ghostAddress}`,
    );

    expect(response.status).toBe(404);
  });

  it("answers 404 for an address with no registered bundle", async () => {
    const app = appWith(addBundleLogs(EMPTY_BUNDLE_INDEX, [logOf(vectorAt(0), 1n)]));

    const response = await app.request(`/bundle/${vectorAt(1).ghostAddress}`);

    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ error: "BundleNotFound" });
  });

  it("answers 400 for an address with a changed character", async () => {
    const address = vectorAt(0).ghostAddress;
    const changed = `${address.slice(0, -1)}${address.endsWith("q") ? "p" : "q"}`;

    const response = await appWith(EMPTY_BUNDLE_INDEX).request(`/bundle/${changed}`);

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      error: "InvalidGhostAddress",
      reason: "checksum",
    });
  });

  it("skips a registered bundle that no ghost address can commit to", async () => {
    const bad = withNonCanonicalOwner(vectorAt(0).keyBundle);
    const index = addBundleLogs(EMPTY_BUNDLE_INDEX, [
      { ...logOf(vectorAt(0), 1n), keyBundle: bad },
      logOf(vectorAt(1), 1n),
    ]);

    expect(bundleCount(index)).toBe(1);
    expect((await appWith(index).request(`/bundle/${vectorAt(1).ghostAddress}`)).status).toBe(200);
  });
});

describe("GET /health", () => {
  it("reports the last directory block that the indexer read", async () => {
    const response = await appWith(EMPTY_BUNDLE_INDEX, 2n ** 60n).request("/health");

    expect(await response.json()).toStrictEqual({
      service: "indexer",
      status: "ok",
      directoryBlock: "1152921504606846976",
      poolBlock: null,
      notes: null,
    });
  });

  it("reports null before the first read", async () => {
    const response = await appWith(EMPTY_BUNDLE_INDEX).request("/health");

    expect(await response.json()).toMatchObject({ directoryBlock: null });
  });
});
