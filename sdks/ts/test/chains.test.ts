import { readFileSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";
import { xLayer, xLayerTestnet } from "../src/chains/index.ts";

describe("chains", () => {
  it("defines X Layer mainnet with the public RPC", () => {
    expect(xLayer.id).toBe(196);
    expect(xLayer.rpcUrls.default.http).toStrictEqual(["https://rpc.xlayer.tech"]);
    expect(xLayer.nativeCurrency).toStrictEqual({ name: "OKB", symbol: "OKB", decimals: 18 });
    expect("testnet" in xLayer).toBe(false);
  });

  it("defines X Layer testnet with the public RPC", () => {
    expect(xLayerTestnet.id).toBe(1952);
    expect(xLayerTestnet.name).toBe("X Layer Testnet");
    expect(xLayerTestnet.rpcUrls.default.http).toStrictEqual(["https://testrpc.xlayer.tech"]);
    expect(xLayerTestnet.testnet).toBe(true);
  });

  it.each([
    ["GhostAccountFactory", xLayerTestnet.contracts.ghostAccountFactory],
    ["GhostDirectory", xLayerTestnet.contracts.ghostDirectory],
    ["GhostPass", xLayerTestnet.contracts.ghostPass],
    ["GhostPool", xLayerTestnet.contracts.ghostPool],
  ] as const)("has the %s of the testnet deployments file", (contract, chainContract) => {
    const deployment = readFileSync(
      new URL(`../../../contracts/deployments/1952/${contract}.json`, import.meta.url),
      "utf8",
    );

    expect(JSON.stringify(chainContract)).toBe(
      JSON.stringify({
        address: /"address": "(0x[0-9a-fA-F]{40})"/.exec(deployment)?.[1],
        blockCreated: Number(/"blockNumber": (\d+)/.exec(deployment)?.[1]),
      }),
    );
  });
});
