import { describe, expect, it } from "vite-plus/test";
import { xLayerTestnet } from "../src/chains/index.ts";
import { createGhostClient, custom, fallback, http } from "../src/index.ts";
import type { GhostClient } from "../src/index.ts";

const wallet = { request: async () => "0x7a0" };

const testClient = () =>
  createGhostClient({
    chain: xLayerTestnet,
    appId: 7,
    transport: custom(wallet),
    verifiers: fallback([http("https://node1.example"), http("https://node2.example")]),
    indexer: http("https://indexer.example"),
    now: () => 1_700_000_000_000,
    randomBytes: (length) => new Uint8Array(length).fill(7),
  });

const describeClient = (client: GhostClient, parameters: { readonly label: string }) =>
  `${parameters.label}: app ${String(client.appId)} on chain ${String(client.chain.id)}`;

describe("createGhostClient", () => {
  it("returns a plain record with the chain, the app ID and the transports", () => {
    const client = testClient();

    expect(client.chain.id).toBe(1952);
    expect(client.appId).toBe(7);
    expect(client.transport).toStrictEqual({ type: "custom", provider: wallet });
    expect(client.verifiers).toStrictEqual({
      type: "fallback",
      transports: [
        { type: "http", url: "https://node1.example" },
        { type: "http", url: "https://node2.example" },
      ],
    });
    expect(client.indexer).toStrictEqual({ type: "http", url: "https://indexer.example" });
    expect(Object.keys(client)).not.toContain("archive");
    expect(client.now()).toBe(1_700_000_000_000);
    expect(client.randomBytes(3)).toStrictEqual(new Uint8Array([7, 7, 7]));
  });

  it("uses the system clock and secure randomness by default", () => {
    const client = createGhostClient({
      chain: xLayerTestnet,
      transport: http("https://rpc.example"),
    });
    const first = client.randomBytes(32);

    expect(client.appId).toBeUndefined();
    expect(first).toHaveLength(32);
    expect(client.randomBytes(32)).not.toStrictEqual(first);
    expect(Math.abs(client.now() - Date.now())).toBeLessThan(1000);
  });

  it("waits with the sleep of the config, or with a timer by default", async () => {
    const waits: Array<number> = [];
    const client = createGhostClient({
      chain: xLayerTestnet,
      transport: http("https://rpc.example"),
      sleep: async (ms) => {
        waits.push(ms);
      },
    });
    const started = Date.now();

    await client.sleep(5000);
    await createGhostClient({ chain: xLayerTestnet, transport: http("https://rpc.example") }).sleep(
      20,
    );

    expect(waits).toStrictEqual([5000]);
    expect(Date.now() - started).toBeGreaterThanOrEqual(15);
  });

  it("lets the caller replace a transport with a spread", () => {
    const client = { ...testClient(), indexer: http("https://my-indexer.example") };

    expect(client.indexer).toStrictEqual({ type: "http", url: "https://my-indexer.example" });
  });

  it("adds actions as methods with extend", () => {
    const client = testClient();
    const extended = client.extend((base) => ({
      describe: (parameters: { readonly label: string }) => describeClient(base, parameters),
    }));

    expect(extended.describe({ label: "test" })).toBe("test: app 7 on chain 1952");
    expect(extended.appId).toBe(7);
    expect("describe" in client).toBe(false);
  });

  it("passes the extended client to the next extend", () => {
    const extended = testClient()
      .extend(() => ({ first: () => 1 }))
      .extend((base) => ({ second: () => base.first() + 1 }));

    expect(extended.second()).toBe(2);
  });
});
