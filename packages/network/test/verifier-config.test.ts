import { bytesToHex } from "viem";
import { describe, expect, it } from "vite-plus/test";
import { loadVerifierConfig } from "../src/index.ts";
import { TEST_NODES, verifierEnv } from "./committee-keys.ts";

const [node1, node2] = TEST_NODES;

const errorOf = (env: Readonly<Record<string, string | undefined>>) => {
  const result = loadVerifierConfig(env);
  return result.isErr() ? result.error : expect.fail("The config loaded, but it must fail.");
};

const BAD_VALUES: Readonly<Record<string, string>> = {
  "two-keys": `${node1.publicKey},${node2.publicKey}`,
  "a-short-third-key": `${node1.publicKey},${node2.publicKey},0x00`,
  "two-urls": "http://127.0.0.1:1,http://127.0.0.1:2",
  "a-bad-url": "http://127.0.0.1:1,ftp://127.0.0.1:2,http://127.0.0.1:3",
};

describe("loadVerifierConfig", () => {
  it("reads the node ID, its key, the committee keys, the RPC and the port from the environment", () => {
    const result = loadVerifierConfig(
      verifierEnv(node2, { PORT: "20401", RPC_URL: "https://rpc.example/v1" }),
    );
    if (result.isErr()) {
      return expect.fail(result.error.message);
    }
    const config = result.value;
    expect(config.nodeId).toBe(2);
    expect(bytesToHex(config.publicKey)).toBe(node2.publicKey);
    expect(config.committee.map((key) => bytesToHex(key))).toEqual(
      TEST_NODES.map((node) => node.publicKey),
    );
    expect(config.rpcUrl).toBe("https://rpc.example/v1");
    expect(config.http).toEqual({ hostname: "127.0.0.1", port: 20_401 });
    expect(config.nonceFile).toBe("nonce.json");
  });

  it("makes node 1 the Leader when VERIFIER_LEADER_ID is not set", () => {
    const result = loadVerifierConfig(verifierEnv(node2));
    expect(result.isOk() && result.value.leaderId).toBe(1);
  });

  it("moves the Leader to the node in VERIFIER_LEADER_ID", () => {
    const result = loadVerifierConfig(verifierEnv(node2, { VERIFIER_LEADER_ID: "3" }));
    expect(result.isOk() && result.value.leaderId).toBe(3);
  });

  it("reads the URLs of the 3 nodes in node order", () => {
    const result = loadVerifierConfig(
      verifierEnv(node1, {
        VERIFIER_NODE_URLS: "https://node1.example, https://node2.example/v1 ,http://10.0.0.3:8080",
      }),
    );
    expect(result.isOk() && result.value.nodeUrls).toEqual([
      "https://node1.example",
      "https://node2.example/v1",
      "http://10.0.0.3:8080",
    ]);
  });

  it("waits 5 seconds for a co-signer unless VERIFIER_COSIGN_TIMEOUT_MS is set", () => {
    const fallback = loadVerifierConfig(verifierEnv(node1));
    const set = loadVerifierConfig(verifierEnv(node1, { VERIFIER_COSIGN_TIMEOUT_MS: "250" }));
    expect(fallback.isOk() && fallback.value.cosignTimeoutMs).toBe(5000);
    expect(set.isOk() && set.value.cosignTimeoutMs).toBe(250);
  });

  it("treats an empty value as missing", () => {
    expect(errorOf(verifierEnv(node1, { RPC_URL: "" }))).toMatchObject({
      _tag: "EnvVarMissingError",
      variable: "RPC_URL",
    });
  });

  it("binds to the HOST value when it is set", () => {
    const result = loadVerifierConfig(verifierEnv(node1, { HOST: "0.0.0.0" }));
    expect(result.isOk() && result.value.http.hostname).toBe("0.0.0.0");
  });

  it.each([
    "VERIFIER_NODE_ID",
    "VERIFIER_MLDSA_KEY",
    "VERIFIER_COMMITTEE_PUBLIC_KEYS",
    "VERIFIER_NONCE_FILE",
    "VERIFIER_NODE_URLS",
    "RPC_URL",
    "PORT",
  ])("names %s when it is missing", (name) => {
    expect(errorOf(verifierEnv(node1, { [name]: undefined }))).toMatchObject({
      _tag: "EnvVarMissingError",
      variable: name,
    });
  });

  it.each([
    ["VERIFIER_NODE_ID", "4"],
    ["VERIFIER_NODE_ID", "1.5"],
    ["VERIFIER_MLDSA_KEY", "0x1234"],
    ["VERIFIER_MLDSA_KEY", `0x${"zz".repeat(32)}`],
    ["VERIFIER_COMMITTEE_PUBLIC_KEYS", "two-keys"],
    ["VERIFIER_COMMITTEE_PUBLIC_KEYS", "a-short-third-key"],
    ["VERIFIER_LEADER_ID", "0"],
    ["VERIFIER_LEADER_ID", "4"],
    ["VERIFIER_NODE_URLS", "two-urls"],
    ["VERIFIER_NODE_URLS", "a-bad-url"],
    ["VERIFIER_COSIGN_TIMEOUT_MS", "0"],
    ["VERIFIER_COSIGN_TIMEOUT_MS", "5s"],
    ["RPC_URL", "not a url"],
    ["RPC_URL", "ftp://rpc.example"],
    ["PORT", "-1"],
    ["PORT", "65536"],
    ["PORT", "80a"],
  ])("rejects %s=%s", (name, value) => {
    expect(errorOf(verifierEnv(node1, { [name]: BAD_VALUES[value] ?? value }))).toMatchObject({
      _tag: "EnvVarInvalidError",
      variable: name,
    });
  });

  it("rejects a key that is not the committee key of the node ID", () => {
    expect(errorOf(verifierEnv(node1, { VERIFIER_NODE_ID: "2" }))).toMatchObject({
      _tag: "NodeKeyNotInCommitteeError",
      nodeId: 2,
    });
  });

  it("never puts the key or the RPC URL in an error message", () => {
    const secretRpc = "https://rpc.example/secret-token";
    const errors = [
      errorOf(verifierEnv(node1, { VERIFIER_MLDSA_KEY: `${node1.seed}00` })),
      errorOf(verifierEnv(node1, { VERIFIER_NODE_ID: "3", RPC_URL: secretRpc })),
      errorOf(verifierEnv(node1, { RPC_URL: "https://rpc.example:99999/secret-token" })),
    ];
    const text = errors.map((error) => `${error.message} ${JSON.stringify(error)}`).join("\n");
    expect(text).not.toContain(node1.seed.slice(2));
    expect(text).not.toContain("secret-token");
  });
});
