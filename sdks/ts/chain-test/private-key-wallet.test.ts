import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { createPublicClient, createWalletClient, getAddress, http as viemHttp } from "viem";
import type { Address, Hex } from "viem";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import { prepareRegisterBundle, submitRegisterBundle } from "../src/actions/index.ts";
import { xLayerTestnet } from "../src/chains/index.ts";
import type { GhostChain } from "../src/chains/index.ts";
import {
  createGhostClient,
  custom,
  http,
  loadCrypto,
  openBag,
  privateKeyWallet,
} from "../src/index.ts";

const RPC = process.env["LOCAL_RPC"] ?? "";
const CONTRACTS_OUT = new URL("../../../contracts/out/", import.meta.url);
const SCRIPT_KEY: Hex = "0x5c1d1bb8e3c1bf7e1e3b3f1f0d7a9d1c2b4a6e8f0a1b3c5d7e9f1a3b5c7d9e1f";
const SCRIPT_ADDRESS: Address = "0x1158c6A1170D2050e3Dd1b05C6CA5c13b32A62c0";

const anvilChain = { ...xLayerTestnet, id: 31_337, name: "Anvil", testnet: true } as const;
const publicClient = createPublicClient({ chain: anvilChain, transport: viemHttp(RPC) });
const walletClient = createWalletClient({ chain: anvilChain, transport: viemHttp(RPC) });

const bytecode = (): Hex => {
  const text = readFileSync(
    new URL("GhostDirectory.sol/GhostDirectory.json", CONTRACTS_OUT),
    "utf8",
  );
  const match = /"bytecode":\{"object":"(0x[0-9a-f]+)"/.exec(text);
  return match?.[1] === undefined
    ? expect.fail("no GhostDirectory bytecode")
    : `0x${match[1].slice(2)}`;
};

const state: { chain?: GhostChain } = {};

beforeAll(async () => {
  expect(RPC, "set LOCAL_RPC to the URL of an anvil node").not.toBe("");
  await loadCrypto({
    wasm: readFileSync(
      createRequire(import.meta.url).resolve("@orbinum/crypto/orbinum_crypto_bg.wasm"),
    ),
  });
  const addresses = await walletClient.getAddresses();
  const funder = addresses[4] ?? expect.fail("anvil has fewer than 5 accounts");
  const deploy = await walletClient.sendTransaction({ account: funder, data: bytecode() });
  const receipt = await publicClient.waitForTransactionReceipt({ hash: deploy });
  const fund = await walletClient.sendTransaction({
    account: funder,
    to: SCRIPT_ADDRESS,
    value: 10n ** 18n,
  });
  await publicClient.waitForTransactionReceipt({ hash: fund });
  state.chain = {
    ...anvilChain,
    contracts: {
      ...anvilChain.contracts,
      ghostDirectory: {
        address: getAddress(receipt.contractAddress ?? expect.fail("no GhostDirectory")),
      },
    },
  };
});

describe("privateKeyWallet on a local chain", () => {
  it("signs a transaction of an action with the key, for an account that the RPC does not hold", async () => {
    const chain = state.chain ?? expect.fail("no setup");
    const client = createGhostClient({
      chain,
      transport: custom(privateKeyWallet(SCRIPT_KEY, http(RPC))),
    });
    const bag = openBag(new Uint8Array(32).fill(0x37));

    const { transactionHash } = await submitRegisterBundle(
      client,
      await prepareRegisterBundle(client, { bag }),
    );

    const transaction = await publicClient.getTransaction({ hash: transactionHash });
    expect(transaction.from).toBe(SCRIPT_ADDRESS.toLowerCase());
    expect(await walletClient.getAddresses()).not.toContain(SCRIPT_ADDRESS);
  });
});
