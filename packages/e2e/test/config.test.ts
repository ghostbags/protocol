import { xLayer } from "@ghostbags/sdk/chains";
import type { GhostChain } from "@ghostbags/sdk/chains";
import { describe, expect, it } from "vite-plus/test";
import { readE2eConfig } from "../src/config.ts";

const KEY = `0x${"4d".repeat(32)}`;
const SEEDS = {
  TESTNET_VERIFIER_1_MLDSA_KEY: `0x${"a1".repeat(32)}`,
  TESTNET_VERIFIER_2_MLDSA_KEY: `0x${"a2".repeat(32)}`,
  TESTNET_VERIFIER_3_MLDSA_KEY: `0x${"a3".repeat(32)}`,
  TESTNET_SCREENER_MLDSA_KEY: `0x${"5c".repeat(32)}`,
};
const TESTNET = {
  GHOSTBAGS_E2E_NETWORK: "testnet",
  E2E_SERVICE_PORT: "20110",
  TESTNET_DEPLOYER_KEY: KEY,
  TESTNET_RELAYER_KEY: `0x${"5e".repeat(32)}`,
  ...SEEDS,
};
const MAINNET = {
  GHOSTBAGS_E2E_NETWORK: "mainnet",
  MAINNET_E2E_KEY: KEY,
  MAINNET_E2E_TOKEN: "0x00000000000000000000000000000000000000b1",
  MAINNET_E2E_INDEXER_URL: "https://indexer.example",
  MAINNET_E2E_VERIFIER_URLS: "https://n1.example,https://n2.example,https://n3.example",
};
const DEPLOYED_MAINNET: GhostChain = {
  ...xLayer,
  contracts: {
    ...xLayer.contracts,
    ghostPool: { address: "0x00000000000000000000000000000000000000a1", blockCreated: 10 },
    ghostPass: { address: "0x00000000000000000000000000000000000000a2" },
    ghostDirectory: { address: "0x00000000000000000000000000000000000000a3", blockCreated: 9 },
  },
};

const errorOf = (env: Readonly<Record<string, string | undefined>>, mainnet?: GhostChain) => {
  const read = readE2eConfig(env, mainnet === undefined ? {} : { mainnet });
  return read.isErr() ? read.error : expect.fail("the config should be refused");
};

describe("the end-to-end config", () => {
  it("needs the network to run on", () => {
    expect(errorOf({})).toMatchObject({
      _tag: "E2eSettingMissingError",
      variable: "GHOSTBAGS_E2E_NETWORK",
    });
    expect(errorOf({ GHOSTBAGS_E2E_NETWORK: "devnet" })).toMatchObject({
      _tag: "E2eSettingInvalidError",
      variable: "GHOSTBAGS_E2E_NETWORK",
    });
  });

  it("reads the local chain and service ports", () => {
    const read = readE2eConfig({
      GHOSTBAGS_E2E_NETWORK: "local",
      ANVIL_PORT: "20100",
      E2E_SERVICE_PORT: "20110",
    });

    expect(read.isOk() && read.value).toStrictEqual({
      network: "local",
      anvilPort: 20_100,
      servicePort: 20_110,
      refundDelay: 86_400,
    });
  });

  it("names a missing or bad port", () => {
    expect(errorOf({ GHOSTBAGS_E2E_NETWORK: "local", E2E_SERVICE_PORT: "20110" })).toMatchObject({
      _tag: "E2eSettingMissingError",
      variable: "ANVIL_PORT",
    });
    expect(
      errorOf({ GHOSTBAGS_E2E_NETWORK: "local", ANVIL_PORT: "20100", E2E_SERVICE_PORT: "65530" }),
    ).toMatchObject({ _tag: "E2eSettingInvalidError", variable: "E2E_SERVICE_PORT" });
  });

  it("reads the testnet keys, the public RPC by default and a short refund delay for the run pool", () => {
    const read = readE2eConfig(TESTNET);

    expect(read.isOk() && read.value).toStrictEqual({
      network: "testnet",
      rpcUrl: "https://testrpc.xlayer.tech",
      servicePort: 20_110,
      refundDelay: 60,
      deployerKey: KEY,
      relayerKey: TESTNET.TESTNET_RELAYER_KEY,
      verifierSeeds: [
        SEEDS.TESTNET_VERIFIER_1_MLDSA_KEY,
        SEEDS.TESTNET_VERIFIER_2_MLDSA_KEY,
        SEEDS.TESTNET_VERIFIER_3_MLDSA_KEY,
      ],
      screenerSeed: SEEDS.TESTNET_SCREENER_MLDSA_KEY,
    });
  });

  it("names a missing or bad testnet key and never shows a key value", () => {
    const missing = errorOf({ ...TESTNET, TESTNET_RELAYER_KEY: "" });
    const bad = errorOf({ ...TESTNET, TESTNET_SCREENER_MLDSA_KEY: `${KEY}00` });

    expect(missing).toMatchObject({
      _tag: "E2eSettingMissingError",
      variable: "TESTNET_RELAYER_KEY",
    });
    expect(bad).toMatchObject({
      _tag: "E2eSettingInvalidError",
      variable: "TESTNET_SCREENER_MLDSA_KEY",
    });
    expect(bad.message).not.toContain(KEY.slice(2));
  });

  it("refuses a refund delay that the pool does not allow", () => {
    expect(errorOf({ ...TESTNET, E2E_REFUND_DELAY: "0" })).toMatchObject({
      _tag: "E2eSettingInvalidError",
      variable: "E2E_REFUND_DELAY",
    });
    expect(errorOf({ ...TESTNET, E2E_REFUND_DELAY: "86401" })).toMatchObject({
      _tag: "E2eSettingInvalidError",
      variable: "E2E_REFUND_DELAY",
    });
  });

  it("refuses mainnet unless the mainnet key is set", () => {
    expect(errorOf({ ...MAINNET, MAINNET_E2E_KEY: undefined }, DEPLOYED_MAINNET)).toMatchObject({
      _tag: "MainnetNotEnabledError",
    });
  });

  it("refuses mainnet in CI", () => {
    expect(errorOf({ ...MAINNET, CI: "true" }, DEPLOYED_MAINNET)).toMatchObject({
      _tag: "MainnetInCiError",
    });
  });

  it("refuses mainnet while the SDK has no mainnet Pool", () => {
    expect(errorOf(MAINNET)).toMatchObject({ _tag: "MainnetNotDeployedError", chainId: 196 });
  });

  it("names a missing or bad mainnet token", () => {
    expect(errorOf({ ...MAINNET, MAINNET_E2E_TOKEN: "" }, DEPLOYED_MAINNET)).toMatchObject({
      _tag: "E2eSettingMissingError",
      variable: "MAINNET_E2E_TOKEN",
    });
    expect(errorOf({ ...MAINNET, MAINNET_E2E_TOKEN: "0x12" }, DEPLOYED_MAINNET)).toMatchObject({
      _tag: "E2eSettingInvalidError",
      variable: "MAINNET_E2E_TOKEN",
    });
  });

  it("refuses an RPC or a service URL that is not HTTPS on mainnet", () => {
    expect(
      errorOf({ ...MAINNET, XLAYER_MAINNET_RPC: "http://rpc.example" }, DEPLOYED_MAINNET),
    ).toMatchObject({ _tag: "E2eSettingInvalidError", variable: "XLAYER_MAINNET_RPC" });
    expect(
      errorOf({ ...MAINNET, MAINNET_E2E_VERIFIER_URLS: "https://n1.example" }, DEPLOYED_MAINNET),
    ).toMatchObject({ _tag: "E2eSettingInvalidError", variable: "MAINNET_E2E_VERIFIER_URLS" });
  });

  it("reads mainnet with the services of their operators when it is enabled", () => {
    const read = readE2eConfig(MAINNET, { mainnet: DEPLOYED_MAINNET });

    expect(read.isOk() && read.value).toStrictEqual({
      network: "mainnet",
      chain: DEPLOYED_MAINNET,
      rpcUrl: "https://rpc.xlayer.tech",
      userKey: KEY,
      token: "0x00000000000000000000000000000000000000b1",
      indexerUrl: "https://indexer.example",
      verifierUrls: ["https://n1.example", "https://n2.example", "https://n3.example"],
    });
  });
});
