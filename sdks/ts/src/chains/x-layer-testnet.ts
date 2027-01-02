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
    ghostDirectory: {
      address: "0xA313e559af24567aD6730310e70FAC0D1A8c5AB1",
      blockCreated: 50_417_347,
    },
    ghostPass: { address: "0x2D58c40Fe38c65b3C64595f099E9261D596c49dE", blockCreated: 50_412_633 },
    ghostPool: { address: "0x8bC80a8f55Bb7A970D83fF1B9C5E36C9396ffba7", blockCreated: 50_417_251 },
    multicall3: { address: "0xcA11bde05977b3631167028862bE2a173976CA11", blockCreated: 624_344 },
  },
  testnet: true,
} as const satisfies GhostChain;
