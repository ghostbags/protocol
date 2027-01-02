import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { setTimeout as sleep } from "node:timers/promises";
import {
  bagBalance,
  custom,
  fallback,
  http,
  isGhostBagsError,
  loadBagSeed,
  loadCrypto,
  openBag,
  privateKeyWallet,
} from "@ghostbags/sdk";
import { scanBag } from "@ghostbags/sdk/actions";
import type { Bag, BagSeedStorage, BagState, GhostClient } from "@ghostbags/sdk";
import { xLayerTestnet } from "@ghostbags/sdk/chains";
import type { Address, GhostChain } from "@ghostbags/sdk/chains";

const stop = (message: string): never => {
  console.error(message);
  return process.exit(1);
};

const fail = (error: unknown): never =>
  stop(isGhostBagsError(error) ? `${error._tag}: ${error.message}` : String(error));

const optional = (name: string): string | undefined => process.env[name] || undefined;

const setting = (name: string, fallbackValue?: string): string =>
  optional(name) ?? fallbackValue ?? stop(`Set ${name}. See packages/examples/README.md.`);

const isAddress = (text: string): text is Address => /^0x[0-9a-fA-F]{40}$/u.test(text);

const address = (name: string, text: string): Address =>
  isAddress(text) ? text : stop(`${name} is not an address: 0x and 40 hex digits.`);

const poolOverride = (pool: string | undefined): GhostChain =>
  pool === undefined
    ? xLayerTestnet
    : {
        ...xLayerTestnet,
        contracts: {
          ...xLayerTestnet.contracts,
          ghostPool: {
            address: address("GHOSTBAGS_POOL_ADDRESS", pool),
            blockCreated: Number(setting("GHOSTBAGS_POOL_FROM_BLOCK")),
          },
        },
      };

const chain = poolOverride(optional("GHOSTBAGS_POOL_ADDRESS"));
const appId = Number(setting("GHOSTBAGS_APP_ID", "0"));
const token = address(
  "GHOSTBAGS_TOKEN",
  setting("GHOSTBAGS_TOKEN", "0x0dC64E812D9Dd4Dd83fB00Fc874d2EA973130848"),
);
const rpc = http(setting("GHOSTBAGS_RPC_URL", xLayerTestnet.rpcUrls.default.http[0]));

const wallet = () => custom(privateKeyWallet(setting("GHOSTBAGS_WALLET_KEY"), rpc));
const indexer = () => http(setting("GHOSTBAGS_INDEXER_URL"));
const network = () => ({
  indexer: indexer(),
  verifiers: fallback(
    setting("GHOSTBAGS_VERIFIER_URLS")
      .split(",")
      .map((url) => http(url.trim())),
  ),
});

const explorer = (transactionHash: string): string =>
  `${chain.blockExplorers.default.url}/tx/${transactionHash}`;

const seedFile = (): BagSeedStorage => {
  const file = setting("GHOSTBAGS_BAG_FILE", "bag.seed");
  return {
    getItem: () => (existsSync(file) ? readFileSync(file, "utf8") : null),
    setItem: (_key, value) => writeFileSync(file, value, { mode: 0o600, flag: "wx" }),
  };
};

const loadCryptoInNode = async (): Promise<void> => {
  const sdk = createRequire(import.meta.resolve("@ghostbags/sdk"));
  await loadCrypto({ wasm: readFileSync(sdk.resolve("@orbinum/crypto/orbinum_crypto_bg.wasm")) });
};

const loadExampleBag = async (): Promise<Bag> => {
  const password = setting("GHOSTBAGS_BAG_PASSWORD");
  await loadCryptoInNode();
  return openBag(await loadBagSeed({ storage: seedFile(), password }));
};

const waitForBalance = async (
  client: GhostClient,
  bag: Bag,
  state: BagState,
  change: bigint,
): Promise<bigint> => {
  const target = bagBalance(state, token) + change;
  let scanned = await scanBag(client, { bag, state });
  while (bagBalance(scanned, token) < target) {
    await sleep(2000);
    scanned = await scanBag(client, { bag, state: scanned });
  }
  return bagBalance(scanned, token);
};

export const example = {
  address,
  appId,
  chain,
  explorer,
  fail,
  indexer,
  loadCryptoInNode,
  loadExampleBag,
  network,
  rpc,
  seedFile,
  setting,
  stop,
  token,
  waitForBalance,
  wallet,
};
