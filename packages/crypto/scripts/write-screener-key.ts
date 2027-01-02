import { mkdirSync, writeFileSync } from "node:fs";
import { Result } from "better-result";
import { screenerPublicKey } from "../src/index.ts";
import { isNetwork, NETWORKS, readSeed } from "./networks.ts";
import type { MissingSeedError } from "./networks.ts";

const LOCAL_TEST_SEED = new Uint8Array(32).fill(0x21);
const LOCAL_CHAIN_ID = 31_337;

const CONFIG_DIR = new URL("../../../contracts/config/screener/", import.meta.url);

type Target = { readonly chainId: number; readonly seed: Result<Uint8Array, MissingSeedError> };

const targetOf = (network: string | undefined): Target | undefined => {
  if (network === "local") {
    return { chainId: LOCAL_CHAIN_ID, seed: Result.ok(LOCAL_TEST_SEED) };
  }
  if (!isNetwork(network)) {
    return undefined;
  }
  const { chainId, envPrefix } = NETWORKS[network];
  return { chainId, seed: readSeed(`${envPrefix}_SCREENER_MLDSA_KEY`) };
};

const main = (network: string | undefined): number => {
  const target = targetOf(network);
  if (target === undefined) {
    console.error("Usage: node scripts/write-screener-key.ts <local|testnet|mainnet>");
    return 2;
  }
  const { chainId } = target;
  return target.seed.andThen(screenerPublicKey).match({
    ok: (key) => {
      mkdirSync(CONFIG_DIR, { recursive: true });
      writeFileSync(
        new URL(`${chainId}.json`, CONFIG_DIR),
        `${JSON.stringify({ chainId, ...key }, null, 2)}\n`,
      );
      console.log(`Wrote contracts/config/screener/${chainId}.json`);
      console.log(`screener key hash ${key.keyHash}`);
      return 0;
    },
    err: (error) => {
      console.error(error.message);
      return 1;
    },
  });
};

process.exitCode = main(process.argv[2]);
