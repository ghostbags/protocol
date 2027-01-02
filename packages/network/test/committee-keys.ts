import { bytesToHex } from "viem";
import type { Hex } from "viem";
import { keygenFromSeed } from "xlayer-pqc/ml-dsa";

export type TestNode = {
  readonly nodeId: 1 | 2 | 3;
  readonly seed: Hex;
  readonly publicKey: Hex;
};

const testNode = (nodeId: 1 | 2 | 3, fill: number): TestNode => {
  const seed = new Uint8Array(32).fill(fill);
  return {
    nodeId,
    seed: bytesToHex(seed),
    publicKey: bytesToHex(keygenFromSeed(seed).publicKey),
  };
};

export const TEST_NODES = [testNode(1, 0xa1), testNode(2, 0xa2), testNode(3, 0xa3)] as const;

export const committeeEnvValue = (): string => TEST_NODES.map((node) => node.publicKey).join(",");

export const verifierEnv = (
  node: TestNode,
  overrides: Readonly<Record<string, string | undefined>> = {},
): Readonly<Record<string, string | undefined>> => ({
  VERIFIER_NODE_ID: String(node.nodeId),
  VERIFIER_MLDSA_KEY: node.seed,
  VERIFIER_COMMITTEE_PUBLIC_KEYS: committeeEnvValue(),
  VERIFIER_NONCE_FILE: "nonce.json",
  VERIFIER_NODE_URLS: "http://127.0.0.1:1,http://127.0.0.1:2,http://127.0.0.1:3",
  RPC_URL: "http://127.0.0.1:1/rpc",
  PORT: "0",
  ...overrides,
});
