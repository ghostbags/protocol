import type { GhostChain } from "./types.ts";

export const xLayerTestnet = {
  id: 1952,
  name: "X Layer Testnet",
  nativeCurrency: { name: "OKB", symbol: "OKB", decimals: 18 },
  rpcUrls: {
    default: { http: ["https://testrpc.xlayer.tech"] },
  },
  blockExplorers: {
    default: { name: "OKX Explorer", url: "https://web3.okx.com/explorer/x-layer-testnet" },
  },
  contracts: {
    ghostAccountFactory: {
      address: "0xB1013949AFE1dCb1ea907440282F0182ad61401b",
      blockCreated: 50_434_648,
    },
    ghostDirectory: {
      address: "0xA313e559af24567aD6730310e70FAC0D1A8c5AB1",
      blockCreated: 50_417_347,
    },
    ghostPass: { address: "0x43Ad0fBC2fc0089deb8710D5b897baffF7860a0d", blockCreated: 50_420_943 },
    ghostPool: { address: "0xE87221708b5e35155f189E7939305B63CeC8C9c3", blockCreated: 50_430_610 },
    multicall3: { address: "0xcA11bde05977b3631167028862bE2a173976CA11", blockCreated: 624_344 },
  },
  testnet: true,
} as const satisfies GhostChain;
