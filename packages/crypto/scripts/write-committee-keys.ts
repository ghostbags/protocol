import { mkdirSync, writeFileSync } from "node:fs";
import { hexToBytes, isHex } from "viem";
import { committeePublicKeys } from "../src/index.ts";

const NETWORKS = {
  testnet: { chainId: 1952, envPrefix: "TESTNET" },
  mainnet: { chainId: 196, envPrefix: "MAINNET" },
} as const;

const CONFIG_DIR = new URL("../../../contracts/config/committee/", import.meta.url);

const isNetwork = (name: string | undefined): name is keyof typeof NETWORKS =>
  name === "testnet" || name === "mainnet";

const seedVariable = (envPrefix: string, node: number): string =>
  `${envPrefix}_VERIFIER_${node}_MLDSA_KEY`;

const readSeed = (name: string): Uint8Array | string => {
  const value = process.env[name] ?? "";
  return isHex(value, { strict: true }) && value.length > 2
    ? hexToBytes(value)
    : `${name} must be set to a 0x-prefixed hex seed.`;
};

const network = process.argv[2];
if (isNetwork(network)) {
  const { chainId, envPrefix } = NETWORKS[network];
  const seeds = [1, 2, 3].map((node) => readSeed(seedVariable(envPrefix, node)));
  const missing = seeds.filter((seed) => typeof seed === "string");
  const present = seeds.filter((seed) => typeof seed !== "string");
  committeePublicKeys(missing.length === 0 ? present : []).match({
    ok: (keys) => {
      const file = { chainId, nodes: keys };
      mkdirSync(CONFIG_DIR, { recursive: true });
      writeFileSync(new URL(`${chainId}.json`, CONFIG_DIR), `${JSON.stringify(file, null, 2)}\n`);
      console.log(`Wrote contracts/config/committee/${chainId}.json`);
      keys.forEach((key) => console.log(`node ${key.node} key hash ${key.keyHash}`));
    },
    err: (error) => {
      console.error(missing.length === 0 ? error.message : missing.join("\n"));
      process.exitCode = 1;
    },
  });
} else {
  console.error("Usage: node scripts/write-committee-keys.ts <testnet|mainnet>");
  process.exitCode = 2;
}
