import { describe, expect, it } from "vite-plus/test";
import {
  DEFAULT_SANCTIONS_URL,
  loadScreenerConfig,
  SCREENER_ENV,
  screenerKeyFromSeed,
  startScreener,
} from "../src/index.ts";

const ANVIL_KEY = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
const ANVIL_ADDRESS = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";
const SCREENER_SEED = `0x${"21".repeat(32)}`;

const screenerEnv = (
  overrides: Readonly<Record<string, string | undefined>> = {},
): Readonly<Record<string, string | undefined>> => ({
  SCREENER_MLDSA_KEY: SCREENER_SEED,
  SCREENER_SENDER_KEY: ANVIL_KEY,
  SCREENER_POOL_ADDRESS: "0x00000000000000000000000000000000000000aa",
  RPC_URL: "http://127.0.0.1:2",
  PORT: "0",
  ...overrides,
});

describe("loadScreenerConfig", () => {
  it("reads the keys, the pool, the RPC URL and the port, with the defaults", () => {
    const config = loadScreenerConfig(screenerEnv());
    if (config.isErr()) {
      return expect.fail(config.error.message);
    }
    expect(config.value.key.publicKey).toBe(
      screenerKeyFromSeed(new Uint8Array(32).fill(0x21)).publicKey,
    );
    expect(config.value.account.address).toBe(ANVIL_ADDRESS);
    expect(config.value.pool.toLowerCase()).toBe("0x00000000000000000000000000000000000000aa");
    expect(config.value.rpcUrl).toBe("http://127.0.0.1:2");
    expect(config.value.sanctionsUrl).toBe(DEFAULT_SANCTIONS_URL);
    expect(config.value.denyList).toEqual([]);
    expect(config.value.listRefreshMs).toBe(3_600_000);
    expect(config.value.pollMs).toBe(5000);
    expect(config.value.maxBatch).toBe(50);
    expect(config.value.http).toEqual({ hostname: "127.0.0.1", port: 0 });
    return undefined;
  });

  it("uses the official OFAC SDN XML as the default sanctions list", () => {
    expect(DEFAULT_SANCTIONS_URL).toBe(
      "https://sanctionslistservice.ofac.treas.gov/api/PublicationPreview/exports/SDN.XML",
    );
  });

  it("reads the optional values", () => {
    const config = loadScreenerConfig(
      screenerEnv({
        SCREENER_SANCTIONS_URL: "http://127.0.0.1:3/list.json",
        SCREENER_DENY_LIST:
          "0x00000000000000000000000000000000000000aA, 0x00000000000000000000000000000000000000bb",
        SCREENER_LIST_REFRESH_MS: "60000",
        SCREENER_POLL_MS: "250",
        SCREENER_MAX_BATCH: "2",
      }),
    );
    if (config.isErr()) {
      return expect.fail(config.error.message);
    }
    expect(config.value.sanctionsUrl).toBe("http://127.0.0.1:3/list.json");
    expect(config.value.denyList.map((address) => address.toLowerCase())).toEqual([
      "0x00000000000000000000000000000000000000aa",
      "0x00000000000000000000000000000000000000bb",
    ]);
    expect(config.value.listRefreshMs).toBe(60_000);
    expect(config.value.pollMs).toBe(250);
    expect(config.value.maxBatch).toBe(2);
    return undefined;
  });

  it.each([SCREENER_ENV.key, SCREENER_ENV.senderKey, SCREENER_ENV.pool, SCREENER_ENV.rpcUrl])(
    "refuses to start without %s",
    (variable) => {
      const config = loadScreenerConfig(screenerEnv({ [variable]: undefined }));
      expect(config.isErr() && config.error).toMatchObject({
        _tag: "EnvVarMissingError",
        variable,
      });
    },
  );

  it.each([
    [SCREENER_ENV.key, "0x1234"],
    [SCREENER_ENV.senderKey, `0x${"00".repeat(32)}`],
    [SCREENER_ENV.pool, "0x1234"],
    [SCREENER_ENV.sanctionsUrl, "ftp://lists.example/sdn.xml"],
    [SCREENER_ENV.denyList, "0x00000000000000000000000000000000000000aa,bob"],
    [SCREENER_ENV.listRefreshMs, "10"],
    [SCREENER_ENV.pollMs, "0"],
    [SCREENER_ENV.maxBatch, "0"],
    [SCREENER_ENV.maxBatch, "501"],
  ])("refuses a bad %s", (variable, value) => {
    const config = loadScreenerConfig(screenerEnv({ [variable]: value }));
    expect(config.isErr() && config.error).toMatchObject({ _tag: "EnvVarInvalidError", variable });
  });

  it("never puts a key in an error message", () => {
    const config = loadScreenerConfig(screenerEnv({ SCREENER_MLDSA_KEY: `${SCREENER_SEED}00` }));
    expect(config.isErr() && config.error.message).not.toContain("2121");
  });
});

describe("startScreener", () => {
  it("does not start without its config", async () => {
    const started = await startScreener(screenerEnv({ SCREENER_POOL_ADDRESS: undefined }));
    expect(started.isErr() && started.error).toMatchObject({
      _tag: "EnvVarMissingError",
      variable: SCREENER_ENV.pool,
    });
  });

  it("does not start when it cannot read the pool, and does not show the RPC URL", async () => {
    const started = await startScreener(screenerEnv(), {
      fetchText: () => expect.fail("the screener must not load the list before it reads the pool"),
    });
    expect(started.isErr() && started.error._tag).toBe("ChainReadError");
    expect(started.isErr() && started.error.message).not.toContain("127.0.0.1:2");
  });
});
