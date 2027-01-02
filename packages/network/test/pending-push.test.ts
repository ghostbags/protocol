import { setTimeout as sleep } from "node:timers/promises";
import { hexToBytes } from "viem";
import type { Hex } from "viem";
import { afterEach, describe, expect, it } from "vite-plus/test";
import {
  buildNoResults,
  createPendingFeed,
  createVerifierApp,
  encodePendingResult,
  KEEP_ALIVE_COMMENT,
  memoryNonceStore,
  nodeKeyFromSeed,
  openResultSigner,
  PENDING_PUSH_PATH,
  serveApp,
} from "../src/index.ts";
import type { SignedResultFields } from "@ghostbags/crypto";
import type { PendingResult, PendingSignature } from "../src/index.ts";
import type { TestNode } from "./committee-keys.ts";
import { TEST_NODES } from "./committee-keys.ts";
import { closeFeeds, subscribe } from "./feed-reader.ts";
import { resultFields, TEST_POOL } from "./result-fields.ts";

const running: Array<{ readonly close: () => Promise<void> }> = [];

afterEach(async () => {
  closeFeeds();
  await Promise.all(running.splice(0).map((service) => service.close()));
});

const COMMITTEE = [
  hexToBytes(TEST_NODES[0].publicKey),
  hexToBytes(TEST_NODES[1].publicKey),
  hexToBytes(TEST_NODES[2].publicKey),
] as const;

const signedBy = async (
  node: TestNode,
  fields: SignedResultFields,
): Promise<PendingSignature & { digest: Hex }> => {
  const signer = await openResultSigner({
    nodeId: node.nodeId,
    key: nodeKeyFromSeed(hexToBytes(node.seed)),
    store: memoryNonceStore(),
  });
  if (signer.isErr()) {
    return expect.fail(signer.error.message);
  }
  const signed = await signer.value.sign(fields);
  return signed.isOk()
    ? {
        nodeId: node.nodeId,
        publicKey: node.publicKey,
        signature: signed.value.signature,
        digest: signed.value.digest,
      }
    : expect.fail(signed.error.message);
};

const pendingResult = async (
  nonce: bigint,
  nodes: ReadonlyArray<TestNode>,
  overrides: Partial<SignedResultFields> = {},
): Promise<PendingResult> => {
  const fields = resultFields(nonce, overrides);
  const signatures = await Promise.all(nodes.map((node) => signedBy(node, fields)));
  return {
    fields,
    digest: signatures[0]?.digest ?? expect.fail("No node signed."),
    signatures: signatures.map(({ nodeId, publicKey, signature }) => ({
      nodeId,
      publicKey,
      signature,
    })),
  };
};

type PeerOptions = {
  readonly keepAliveMs?: number;
  readonly internalBodyBytes?: number;
};

const OWN_POOL = { chainId: 1952n, address: TEST_POOL } as const;

const peerApp = async (options: PeerOptions = {}) => {
  const [, node] = TEST_NODES;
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
    committee: COMMITTEE,
    signer: signer.value,
    build: buildNoResults,
    pool: OWN_POOL,
    keepAliveMs: options.keepAliveMs,
    internalBodyBytes: options.internalBodyBytes,
  });
};

type PeerApp = Readonly<Pick<Awaited<ReturnType<typeof peerApp>>, "request">>;

const push = (app: PeerApp, body: unknown) =>
  app.request(PENDING_PUSH_PATH, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

const [node1, node2, node3] = TEST_NODES;

const FORGED: Hex = `0x${"ab".repeat(3309)}`;
const OTHER_DATA: Hex = "0x0103";

describe("POST /internal/pending", () => {
  it("refuses a result for another Pool, so a result for its own Pool still gets on the feed", async () => {
    const app = await peerApp();
    const other = await pendingResult(100n, [node1, node3], {
      pool: "0x00000000000000000000000000000000000000bb",
    });
    const foreign = await push(app, encodePendingResult(other));
    expect(foreign.status).toBe(422);
    expect(await foreign.json()).toMatchObject({ error: "OtherPool" });
    const own = await pendingResult(4n, [node1, node3]);
    const response = await push(app, encodePendingResult(own));
    expect(response.status).toBe(200);
  });

  it("refuses a result for another chain", async () => {
    const app = await peerApp();
    const other = await pendingResult(4n, [node1, node3], { chainId: 196n });
    const response = await push(app, encodePendingResult(other));
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ error: "OtherPool" });
  });

  it("refuses a body larger than the limit before it reads it", async () => {
    const app = await peerApp({ internalBodyBytes: 1024 });
    const response = await push(app, { padding: "a".repeat(2048) });
    expect(response.status).toBe(413);
    expect(await response.json()).toMatchObject({ error: "TooLarge" });
  });

  it("accepts a result with 2 valid committee signatures", async () => {
    const app = await peerApp();
    const result = await pendingResult(4n, [node1, node3]);
    const response = await push(app, encodePendingResult(result));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ nonce: "4", digest: result.digest });
  });

  it("refuses a result with only 1 signature", async () => {
    const app = await peerApp();
    const result = await pendingResult(4n, [node1]);
    const response = await push(app, encodePendingResult(result));
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ error: "BadSignatures" });
  });

  it("refuses a result with a signature that is not valid", async () => {
    const app = await peerApp();
    const result = await pendingResult(4n, [node1, node2]);
    const forged = {
      ...result,
      signatures: result.signatures.map((signed) =>
        signed.nodeId === 2 ? { ...signed, signature: FORGED } : signed,
      ),
    };
    const response = await push(app, encodePendingResult(forged));
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ error: "BadSignatures" });
  });

  it("refuses a result whose digest is not the digest of its fields", async () => {
    const app = await peerApp();
    const result = await pendingResult(4n, [node1, node2]);
    const changed = { ...result, fields: { ...result.fields, publicData: OTHER_DATA } };
    const response = await push(app, encodePendingResult(changed));
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ error: "DigestMismatch" });
  });

  it("refuses a result that is older than the last one", async () => {
    const app = await peerApp();
    expect(
      (await push(app, encodePendingResult(await pendingResult(5n, [node1, node2])))).status,
    ).toBe(200);
    const response = await push(app, encodePendingResult(await pendingResult(4n, [node1, node2])));
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: "StaleResult" });
  });

  it("refuses a body that is not a pending result", async () => {
    const app = await peerApp();
    const response = await push(app, { fields: {} });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: "BadRequest" });
  });
});

describe("GET /pending keep-alive", () => {
  it("sends a comment while no result waits", async () => {
    const started = await serveApp(await peerApp({ keepAliveMs: 20 }), {
      hostname: "127.0.0.1",
      port: 0,
    });
    if (started.isErr()) {
      return expect.fail(started.error.message);
    }
    running.push(started.value);
    const feed = await subscribe(`http://127.0.0.1:${started.value.port}`);
    await sleep(100);
    expect(feed.raw()).toContain(KEEP_ALIVE_COMMENT);
    expect(feed.events()).toEqual([]);
    return undefined;
  });
});
