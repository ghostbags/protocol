import { mkdirSync, writeFileSync } from "node:fs";
import { hexToBytes, isHex } from "viem";
import { screenerPublicKey } from "../src/index.ts";

const LOCAL_TEST_SEED = new Uint8Array(32).fill(0x21);

const NETWORKS = {
  local: { chainId: 31_337, seedVariable: undefined },
  testnet: { chainId: 1952, seedVariable: "TESTNET_SCREENER_MLDSA_KEY" },
  mainnet: { chainId: 196, seedVariable: "MAINNET_SCREENER_MLDSA_KEY" },
} as const;

const CONFIG_DIR = new URL("../../../contracts/config/screener/", import.meta.url);

const isNetwork = (name: string | undefined): name is keyof typeof NETWORKS =>
  name === "local" || name === "testnet" || name === "mainnet";

const readSeed = (name: string | undefined): Uint8Array | string => {
  if (name === undefined) {
    return LOCAL_TEST_SEED;
  }
  const value = process.env[name] ?? "";
  return isHex(value, { strict: true }) && value.length > 2
    ? hexToBytes(value)
    : `${name} must be set to a 0x-prefixed hex seed.`;
};

const network = process.argv[2];
if (isNetwork(network)) {
  const { chainId, seedVariable } = NETWORKS[network];
  const seed = readSeed(seedVariable);
  if (typeof seed === "string") {
    console.error(seed);
    process.exitCode = 1;
  } else {
    screenerPublicKey(seed).match({
      ok: (key) => {
        mkdirSync(CONFIG_DIR, { recursive: true });
        const file = { chainId, ...key };
        writeFileSync(new URL(`${chainId}.json`, CONFIG_DIR), `${JSON.stringify(file, null, 2)}\n`);
        console.log(`Wrote contracts/config/screener/${chainId}.json`);
        console.log(`screener key hash ${key.keyHash}`);
      },
      err: (error) => {
        console.error(error.message);
        process.exitCode = 1;
      },
    });
  }
} else {
  console.error("Usage: node scripts/write-screener-key.ts <local|testnet|mainnet>");
  process.exitCode = 2;
}
