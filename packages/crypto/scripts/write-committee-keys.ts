import { mkdirSync, writeFileSync } from "node:fs";
import { Result } from "better-result";
import { committeePublicKeys } from "../src/index.ts";
import { isNetwork, NETWORKS, readSeed } from "./networks.ts";

const CONFIG_DIR = new URL("../../../contracts/config/committee/", import.meta.url);

const seedVariable = (envPrefix: string, node: number): string =>
  `${envPrefix}_VERIFIER_${node}_MLDSA_KEY`;

const main = (network: string | undefined): number => {
  if (!isNetwork(network)) {
    console.error("Usage: node scripts/write-committee-keys.ts <testnet|mainnet>");
    return 2;
  }
  const { chainId, envPrefix } = NETWORKS[network];
  const seeds = [1, 2, 3].map((node) => readSeed(seedVariable(envPrefix, node)));
  const missing = seeds.flatMap((seed) => (seed.isErr() ? [seed.error.message] : []));
  if (missing.length > 0) {
    console.error(missing.join("\n"));
    return 1;
  }
  return Result.all(seeds)
    .andThen((present) => committeePublicKeys(present))
    .match({
      ok: (keys) => {
        mkdirSync(CONFIG_DIR, { recursive: true });
        writeFileSync(
          new URL(`${chainId}.json`, CONFIG_DIR),
          `${JSON.stringify({ chainId, nodes: keys }, null, 2)}\n`,
        );
        console.log(`Wrote contracts/config/committee/${chainId}.json`);
        keys.forEach((key) => console.log(`node ${key.node} key hash ${key.keyHash}`));
        return 0;
      },
      err: (error) => {
        console.error(error.message);
        return 1;
      },
    });
};

process.exitCode = main(process.argv[2]);
