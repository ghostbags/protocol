import { describe, expect, it } from "vite-plus/test";
import { loadRelayerConfig, RELAYER_ENV, startRelayer } from "../src/index.ts";

const ANVIL_KEY = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
const ANVIL_ADDRESS = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";

const relayerEnv = (
  overrides: Readonly<Record<string, string | undefined>> = {},
): Readonly<Record<string, string | undefined>> => ({
  RELAYER_KEY: ANVIL_KEY,
  RELAYER_FEED_URLS: "http://127.0.0.1:1,https://node-2.example",
  RELAYER_POOL_ADDRESS: "0x00000000000000000000000000000000000000aa",
  RPC_URL: "http://127.0.0.1:2",
  PORT: "0",
  ...overrides,
});

describe("loadRelayerConfig", () => {
  it("reads the relayer key, the 2 feeds, the pool, the RPC URL and the port", () => {
    const config = loadRelayerConfig(relayerEnv());
    if (config.isErr()) {
      return expect.fail(config.error.message);
    }
    expect(config.value.account.address).toBe(ANVIL_ADDRESS);
    expect(config.value.address).toBe(ANVIL_ADDRESS);
    expect(config.value.feedUrls).toEqual(["http://127.0.0.1:1", "https://node-2.example"]);
    expect(config.value.pool.toLowerCase()).toBe("0x00000000000000000000000000000000000000aa");
    expect(config.value.rpcUrl).toBe("http://127.0.0.1:2");
    expect(config.value.retryMs).toBe(1000);
    expect(config.value.idleMs).toBe(45_000);
    expect(config.value.http).toEqual({ hostname: "127.0.0.1", port: 0 });
    return undefined;
  });

  it("reads the retry time", () => {
    const config = loadRelayerConfig(relayerEnv({ RELAYER_RETRY_MS: "250" }));
    expect(config.isOk() && config.value.retryMs).toBe(250);
  });

  it("reads the feed idle time", () => {
    const config = loadRelayerConfig(relayerEnv({ RELAYER_FEED_IDLE_MS: "2000" }));
    expect(config.isOk() && config.value.idleMs).toBe(2000);
  });

  it.each([
    [RELAYER_ENV.key, "EnvVarMissingError"],
    [RELAYER_ENV.feedUrls, "EnvVarMissingError"],
    [RELAYER_ENV.pool, "EnvVarMissingError"],
    [RELAYER_ENV.rpcUrl, "EnvVarMissingError"],
  ])("refuses to start without %s", (variable, tag) => {
    const config = loadRelayerConfig(relayerEnv({ [variable]: undefined }));
    expect(config.isErr() && config.error).toMatchObject({ _tag: tag, variable });
  });

  it.each([
    [RELAYER_ENV.key, "0x1234"],
    [RELAYER_ENV.key, `0x${"00".repeat(32)}`],
    [RELAYER_ENV.feedUrls, "http://127.0.0.1:1"],
    [RELAYER_ENV.feedUrls, "http://127.0.0.1:1,ftp://node-2.example"],
    [RELAYER_ENV.pool, "0x1234"],
    [RELAYER_ENV.retryMs, "0"],
    [RELAYER_ENV.idleMs, "999"],
  ])("refuses a bad %s", (variable, value) => {
    const config = loadRelayerConfig(relayerEnv({ [variable]: value }));
    expect(config.isErr() && config.error).toMatchObject({ _tag: "EnvVarInvalidError", variable });
  });

  it("never puts the key in an error message", () => {
    const config = loadRelayerConfig(relayerEnv({ RELAYER_KEY: `${ANVIL_KEY}00` }));
    expect(config.isErr() && config.error.message).not.toContain(ANVIL_KEY.slice(2));
  });
});

describe("startRelayer", () => {
  it("does not start without the relayer key", async () => {
    const started = await startRelayer(relayerEnv({ RELAYER_KEY: undefined }));
    expect(started.isErr() && started.error).toMatchObject({
      _tag: "EnvVarMissingError",
      variable: "RELAYER_KEY",
    });
  });

  it("serves its health route with its address", async () => {
    const started = await startRelayer(relayerEnv({ RELAYER_RETRY_MS: "50" }));
    if (started.isErr()) {
      return expect.fail(started.error.message);
    }
    const response = await fetch(`http://127.0.0.1:${started.value.port}/health`);
    await started.value.close();
    expect(await response.json()).toMatchObject({
      service: "relayer",
      status: "degraded",
      address: ANVIL_ADDRESS,
      sent: 0,
      lastLandedNonce: null,
    });
    return undefined;
  });
});
