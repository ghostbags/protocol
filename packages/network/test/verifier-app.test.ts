import { hexToBytes } from "viem";
import { describe, expect, it } from "vite-plus/test";
import {
  buildNoResults,
  createPendingFeed,
  createVerifierApp,
  memoryNonceStore,
  nodeKeyFromSeed,
  openResultSigner,
} from "../src/index.ts";
import { TEST_NODES } from "./committee-keys.ts";
import { resultFields } from "./result-fields.ts";

const [, node] = TEST_NODES;

const appWithSigner = async () => {
  const signer = await openResultSigner({
    nodeId: node.nodeId,
    key: nodeKeyFromSeed(hexToBytes(node.seed)),
    store: memoryNonceStore(),
  });
  if (signer.isErr()) {
    return expect.fail(signer.error.message);
  }
  return {
    app: createVerifierApp({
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
    }),
    signer: signer.value,
  };
};

describe("verifier routes", () => {
  it("reports the node ID and no last nonce before the node signs", async () => {
    const { app } = await appWithSigner();
    const response = await app.request("/health");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      service: "verifier",
      status: "ok",
      nodeId: 2,
      lastNonce: null,
    });
  });

  it("reports the last signed nonce as a decimal string", async () => {
    const { app, signer } = await appWithSigner();
    await signer.sign(resultFields(2n ** 64n + 1n));
    const response = await app.request("/health");
    expect(await response.json()).toMatchObject({ nodeId: 2, lastNonce: "18446744073709551617" });
  });

  it("answers an unknown route with a JSON 404", async () => {
    const { app } = await appWithSigner();
    const response = await app.request("/nothing-here");
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({
      error: "NotFound",
      message: "There is no such route.",
    });
  });
});
