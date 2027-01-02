import { join } from "node:path";
import { hexToBytes } from "viem";
import { describe, expect, it } from "vite-plus/test";
import {
  buildNoResults,
  createArchiveApp,
  createIndexerApp,
  createPendingFeed,
  createScreenerApp,
  createServiceApp,
  createVerifierApp,
  directoryStore,
  EMPTY_BUNDLE_INDEX,
  memoryNonceStore,
  nodeKeyFromSeed,
  openResultSigner,
  relayerHealth,
  relayerHealthRoutes,
} from "../src/index.ts";
import { TEST_COMMITTEE } from "./archive-uploads.ts";
import { TEST_NODES } from "./committee-keys.ts";
import { fakeScreeningPool } from "./fake-screening-pool.ts";

const ADDRESS = "0xd49B620418D774b15A6b7bA86c3802682e6fBDe2";

const [node] = TEST_NODES;

const verifierApp = async (healthy?: () => boolean) => {
  const signer = await openResultSigner({
    nodeId: node.nodeId,
    key: nodeKeyFromSeed(hexToBytes(node.seed)),
    store: memoryNonceStore(),
  });
  if (signer.isErr()) {
    return expect.fail(signer.error.message);
  }
  return createVerifierApp({
    feed: createPendingFeed(),
    nodeId: node.nodeId,
    leaderId: 1,
    committee: [
      hexToBytes(TEST_NODES[0].publicKey),
      hexToBytes(TEST_NODES[1].publicKey),
      hexToBytes(TEST_NODES[2].publicKey),
    ],
    signer: signer.value,
    build: buildNoResults,
    healthy,
  });
};

const COPIES = join(import.meta.dirname, "..", ".vitest", "health-archive");

const apps = {
  archive: createArchiveApp({
    committee: TEST_COMMITTEE,
    maxProofBytes: 8192,
    copies: [directoryStore(join(COPIES, "1")), directoryStore(join(COPIES, "2"))],
  }),
  indexer: createIndexerApp({
    bundles: () => EMPTY_BUNDLE_INDEX,
    directoryBlock: () => undefined,
    notes: () => undefined,
    poolBlock: () => undefined,
  }),
  relayer: createServiceApp().route(
    "/",
    relayerHealthRoutes({
      address: ADDRESS,
      status: () => ({
        feeds: [{ connected: false }],
        sent: 0,
        lastLandedNonce: undefined,
        failing: false,
      }),
    }),
  ),
  screener: createScreenerApp({
    address: ADDRESS,
    pool: fakeScreeningPool(),
    decision: () => undefined,
    lastReport: () => undefined,
    sanctionsList: () => undefined,
  }),
  verifier: await verifierApp(),
} as const;

describe("the health route of every service", () => {
  it.each(Object.entries(apps))(
    "%s answers with its name, a status, no caching and any origin",
    async (service, app) => {
      const response = await app.request("/health");

      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(response.headers.get("access-control-allow-origin")).toBe("*");
      expect(await response.json()).toMatchObject({
        service,
        status: expect.stringMatching(/^(ok|degraded)$/),
      });
    },
  );
});

describe("the verifier health route", () => {
  it("says degraded when the Pool view of the node is not healthy", async () => {
    const app = await verifierApp(() => false);
    const response = await app.request("/health");
    expect(await response.json()).toMatchObject({ service: "verifier", status: "degraded" });
  });

  it("says ok when the Pool view of the node is healthy", async () => {
    const app = await verifierApp(() => true);
    const response = await app.request("/health");
    expect(await response.json()).toMatchObject({ service: "verifier", status: "ok" });
  });
});

describe("the relayer health", () => {
  const connected = [{ connected: true }] as const;

  it("says degraded while its last send failed, with a connected feed", () => {
    const health = relayerHealth(ADDRESS, {
      feeds: connected,
      sent: 0,
      lastLandedNonce: undefined,
      failing: true,
    });
    expect(health.status).toBe("degraded");
  });

  it("says ok when a feed is connected and no send fails", () => {
    const health = relayerHealth(ADDRESS, {
      feeds: connected,
      sent: 1,
      lastLandedNonce: 0n,
      failing: false,
    });
    expect(health.status).toBe("ok");
  });
});
