import { resultDigest } from "@ghostbags/crypto";
import type { SignedResultFields } from "@ghostbags/crypto";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import type { Hex } from "viem";
import { bytesToHex, hexToBytes, keccak256 } from "viem";
import { expect } from "vite-plus/test";
import { encodeFields } from "../src/verifier/wire.ts";
import type { Committee, NodeId } from "../src/index.ts";
import { nodeKeyFromSeed } from "../src/index.ts";
import type { TestNode } from "./committee-keys.ts";
import { TEST_NODES } from "./committee-keys.ts";
import { resultFields } from "./result-fields.ts";

export const TEST_COMMITTEE: Committee = [
  hexToBytes(TEST_NODES[0].publicKey),
  hexToBytes(TEST_NODES[1].publicKey),
  hexToBytes(TEST_NODES[2].publicKey),
];

export const testProof = (fill: number, size = 4096): Uint8Array =>
  new Uint8Array(size).map((_, index) => (index * 7 + fill) % 256);

export const digestOf = (fields: SignedResultFields): Hex => {
  const digest = resultDigest(fields);
  return digest.isOk() ? digest.value : expect.fail(digest.error.message);
};

export const signDigest = (node: TestNode, digest: Hex): Hex =>
  bytesToHex(ml_dsa65.sign(hexToBytes(digest), nodeKeyFromSeed(hexToBytes(node.seed)).secretKey));

export type UploadSigner = {
  readonly nodeId: NodeId;
  readonly signer: TestNode;
};

export const signedBy = (nodeIds: ReadonlyArray<NodeId>): ReadonlyArray<UploadSigner> =>
  nodeIds.map((nodeId) => ({ nodeId, signer: TEST_NODES[nodeId - 1] ?? expect.fail("no node") }));

export type UploadParts = {
  readonly proof: Uint8Array;
  readonly fields?: Partial<SignedResultFields>;
  readonly signers?: ReadonlyArray<UploadSigner>;
};

export const uploadBody = (parts: UploadParts) => {
  const fields = resultFields(7n, { proofHash: keccak256(parts.proof), ...parts.fields });
  const digest = digestOf(fields);
  const signers = parts.signers ?? signedBy([1, 2, 3]);
  return {
    proof: bytesToHex(parts.proof),
    result: {
      fields: encodeFields(fields),
      digest,
      signatures: signers.map(({ nodeId, signer }) => ({
        nodeId,
        publicKey: signer.publicKey,
        signature: signDigest(signer, digest),
      })),
    },
  };
};

export const putRequest = (body: unknown): RequestInit => ({
  method: "PUT",
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});
