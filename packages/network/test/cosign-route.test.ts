import type { SignedResultFields } from "@ghostbags/crypto";
import { resultDigest } from "@ghostbags/crypto";
import type { Hex } from "viem";
import { hexToBytes } from "viem";
import { describe, expect, it } from "vite-plus/test";
import { verify } from "xlayer-pqc/ml-dsa";
import {
  createPendingFeed,
  createVerifierApp,
  decodeNodeSignature,
  encodeCosignRequest,
  memoryNonceStore,
  nodeKeyFromSeed,
  openResultSigner,
  signCosignRequest,
} from "../src/index.ts";
import type { NodeId, ResultRequest, ResultSigner } from "../src/index.ts";
import { TEST_NODES } from "./committee-keys.ts";
import type { TestNode } from "./committee-keys.ts";
import { fakePool, fieldsFor, GENESIS, valueRequest } from "./fake-pool.ts";
import type { FakePool } from "./fake-pool.ts";

const [node1, node2, node3] = TEST_NODES;

const committee = [
  hexToBytes(node1.publicKey),
  hexToBytes(node2.publicKey),
  hexToBytes(node3.publicKey),
] as const;

const signerOf = async (node: TestNode): Promise<ResultSigner> => {
  const signer = await openResultSigner({
    nodeId: node.nodeId,
    key: nodeKeyFromSeed(hexToBytes(node.seed)),
    store: memoryNonceStore(),
  });
  return signer.isOk() ? signer.value : expect.fail(signer.error.message);
};

const cosignerApp = async (
  node: TestNode,
  options: {
    readonly leaderId?: NodeId;
    readonly pool?: FakePool;
    readonly internalBodyBytes?: number;
  } = {},
) => {
  const signer = await signerOf(node);
  const app = createVerifierApp({
    feed: createPendingFeed(),
    nodeId: node.nodeId,
    leaderId: options.leaderId ?? 1,
    committee,
    signer,
    build: (options.pool ?? fakePool()).build,
    internalBodyBytes: options.internalBodyBytes,
  });
  return { app, signer };
};

const digestOf = (fields: SignedResultFields): Hex => {
  const digest = resultDigest(fields);
  return digest.isOk() ? digest.value : expect.fail(digest.error.message);
};

const signAs = (node: TestNode, fields: SignedResultFields): Hex =>
  signCosignRequest(nodeKeyFromSeed(hexToBytes(node.seed)), digestOf(fields));

const cosignBody = (
  request: ResultRequest,
  fields: SignedResultFields,
  leader: { readonly nodeId: NodeId; readonly signedBy?: TestNode } = { nodeId: 1 },
): string =>
  JSON.stringify(
    encodeCosignRequest({
      request,
      fields,
      leader: {
        nodeId: leader.nodeId,
        signature: signAs(leader.signedBy ?? TEST_NODES[leader.nodeId - 1] ?? node1, fields),
      },
    }),
  );

type CosignerApp = Awaited<ReturnType<typeof cosignerApp>>["app"];

const post = (app: Readonly<Pick<CosignerApp, "request">>, body: string) =>
  app.request("/internal/cosign", {
    method: "POST",
    body,
    headers: { "content-type": "application/json" },
  });

describe("POST /internal/cosign", () => {
  it("refuses a body larger than the limit before it reads it", async () => {
    const { app, signer } = await cosignerApp(node2, { internalBodyBytes: 1024 });
    const response = await post(app, JSON.stringify({ padding: "a".repeat(2048) }));
    expect(response.status).toBe(413);
    expect(await response.json()).toMatchObject({ error: "TooLarge" });
    expect(signer.lastNonce()).toBeUndefined();
  });

  it("signs a result that the co-signer recomputes itself", async () => {
    const { app } = await cosignerApp(node2);
    const fields = fieldsFor(GENESIS, "shield-1");
    const response = await post(app, cosignBody(valueRequest("shield-1"), fields));
    expect(response.status).toBe(200);
    const signed = decodeNodeSignature(await response.json());
    expect(signed).toMatchObject({ nodeId: 2, nonce: 0n, digest: digestOf(fields) });
    expect(
      verify(
        hexToBytes(node2.publicKey),
        hexToBytes(digestOf(fields)),
        hexToBytes(signed?.signature ?? "0x"),
      ),
    ).toBe(true);
  });

  it("refuses a result that it cannot recompute", async () => {
    const { app, signer } = await cosignerApp(node2);
    const request: ResultRequest = { kind: "commitShields", input: { other: 1 } };
    const response = await post(app, cosignBody(request, fieldsFor(GENESIS, "shield-1")));
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ error: "CannotRecompute" });
    expect(signer.lastNonce()).toBeUndefined();
  });

  it("refuses a result that differs from its own recompute", async () => {
    const pool = fakePool({ root: `0x${"07".repeat(48)}`, nonce: 0n });
    const { app, signer } = await cosignerApp(node2, { pool });
    const response = await post(
      app,
      cosignBody(valueRequest("shield-1"), fieldsFor(GENESIS, "shield-1")),
    );
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ error: "ResultMismatch" });
    expect(signer.lastNonce()).toBeUndefined();
  });

  it("refuses a request from a node that is not the Leader", async () => {
    const { app } = await cosignerApp(node2);
    const fields = fieldsFor(GENESIS, "shield-1");
    const response = await post(app, cosignBody(valueRequest("shield-1"), fields, { nodeId: 3 }));
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: "NotLeader" });
  });

  it("refuses a Leader signature on the result digest in place of the co-sign request", async () => {
    const { app } = await cosignerApp(node2);
    const fields = fieldsFor(GENESIS, "shield-1");
    const leaderSigner = await signerOf(node1);
    const resultSignature = await leaderSigner.sign(fields);
    const body = JSON.stringify(
      encodeCosignRequest({
        request: valueRequest("shield-1"),
        fields,
        leader: {
          nodeId: 1,
          signature: resultSignature.isOk() ? resultSignature.value.signature : "0x",
        },
      }),
    );
    const response = await post(app, body);
    expect(response.status).toBe(403);
  });

  it("refuses a request that the Leader key did not sign", async () => {
    const { app, signer } = await cosignerApp(node2);
    const fields = fieldsFor(GENESIS, "shield-1");
    const response = await post(
      app,
      cosignBody(valueRequest("shield-1"), fields, { nodeId: 1, signedBy: node3 }),
    );
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: "BadLeaderSignature" });
    expect(signer.lastNonce()).toBeUndefined();
  });

  it("follows the Leader that the config names", async () => {
    const { app } = await cosignerApp(node2, { leaderId: 3 });
    const fields = fieldsFor(GENESIS, "shield-1");
    const fromNode1 = await post(app, cosignBody(valueRequest("shield-1"), fields));
    const fromNode3 = await post(app, cosignBody(valueRequest("shield-1"), fields, { nodeId: 3 }));
    expect(fromNode1.status).toBe(403);
    expect(fromNode3.status).toBe(200);
  });

  it("does not co-sign on the Leader node", async () => {
    const { app } = await cosignerApp(node1);
    const fields = fieldsFor(GENESIS, "shield-1");
    const response = await post(app, cosignBody(valueRequest("shield-1"), fields));
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: "NotCosigner" });
  });

  it("refuses a second, different result for a nonce that it has signed", async () => {
    const pool = fakePool();
    const { app } = await cosignerApp(node2, { pool });
    await post(app, cosignBody(valueRequest("shield-1"), fieldsFor(GENESIS, "shield-1")));
    const response = await post(
      app,
      cosignBody(valueRequest("shield-2"), fieldsFor(GENESIS, "shield-2")),
    );
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: "NonceAlreadySigned" });
  });

  it.each([
    ["not JSON", "{"],
    ["no leader signature", JSON.stringify({ request: valueRequest("x"), fields: {} })],
    ["a bad nonce", JSON.stringify({ request: valueRequest("x"), fields: { nonce: "-1" } })],
  ])("refuses a body with %s", async (_, body) => {
    const { app } = await cosignerApp(node2);
    const response = await post(app, body);
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: "BadRequest" });
  });
});
