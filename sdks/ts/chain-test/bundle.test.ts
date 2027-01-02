import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { setTimeout as sleep } from "node:timers/promises";
import { startIndexer } from "@ghostbags/network";
import type { RunningIndexer } from "@ghostbags/network";
import { createPublicClient, createWalletClient, getAddress, http as viemHttp } from "viem";
import type { Address, Hex } from "viem";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import { getBundle, prepareRegisterBundle, submitRegisterBundle } from "../src/actions/index.ts";
import { xLayerTestnet } from "../src/chains/index.ts";
import type { GhostChain } from "../src/chains/index.ts";
import { createGhostClient, http, isGhostBagsError, loadCrypto, openBag } from "../src/index.ts";
import type { Bag, Fetch, GhostBagsError, GhostClient } from "../src/index.ts";

const RPC = process.env["LOCAL_RPC"] ?? "";
const CONTRACTS_OUT = new URL("../../../contracts/out/", import.meta.url);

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

const rejectionOf = <Value>(run: () => Promise<Value>): Promise<GhostBagsError> =>
  run().then(
    () => expect.fail("the action should reject"),
    (error: unknown) =>
      isGhostBagsError(error) ? error : expect.fail(`not a Ghost Bags error: ${String(error)}`),
  );

type Setup = {
  readonly chain: GhostChain;
  readonly indexer: RunningIndexer;
  readonly indexerUrl: string;
  readonly registering: GhostClient;
  readonly sender: GhostClient;
};

const bagOf = (fill: number): Bag => openBag(new Uint8Array(32).fill(fill));

const state: { setup?: Setup } = {};

const setup = (): Setup => state.setup ?? expect.fail("no setup");

const waitForBlock = async (indexer: RunningIndexer, block: bigint): Promise<void> => {
  for (let attempt = 0; attempt < 400; attempt++) {
    const last = indexer.directoryBlock();
    if (last !== undefined && last >= block) {
      return;
    }
    await sleep(25);
  }
  expect.fail(`The indexer did not read block ${block}.`);
};

const register = async (bag: Bag): Promise<bigint> => {
  const { registering, indexer } = setup();
  const result = await submitRegisterBundle(
    registering,
    await prepareRegisterBundle(registering, { bag }),
  );
  await waitForBlock(indexer, result.blockNumber);
  return result.blockNumber;
};

const indexerServing =
  (keyBundle: Hex): Fetch =>
  async () =>
    Response.json({
      ghostAddress: "ignored",
      keyBundle,
      commitment: `0x${"00".repeat(32)}`,
      blockNumber: "1",
      transactionHash: `0x${"00".repeat(32)}`,
    });

beforeAll(async () => {
  expect(RPC, "set LOCAL_RPC to the URL of an anvil node").not.toBe("");
  const require = createRequire(import.meta.url);
  await loadCrypto({
    wasm: readFileSync(require.resolve("@orbinum/crypto/orbinum_crypto_bg.wasm")),
  });
  const [deployer] = await walletClient.getAddresses();
  const account: Address = deployer ?? expect.fail("anvil has no accounts");
  const hash = await walletClient.sendTransaction({ account, data: bytecode() });
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  const directory = getAddress(receipt.contractAddress ?? expect.fail("no GhostDirectory"));
  const started = await startIndexer({
    RPC_URL: RPC,
    PORT: "0",
    INDEXER_DIRECTORY_ADDRESS: directory,
    INDEXER_DIRECTORY_FROM_BLOCK: receipt.blockNumber.toString(),
    INDEXER_POLL_MS: "20",
  });
  const indexer = started.isOk() ? started.value : expect.fail(started.error.message);
  const indexerUrl = `http://127.0.0.1:${indexer.port}`;
  const chain: GhostChain = {
    ...anvilChain,
    contracts: { ...anvilChain.contracts, ghostDirectory: { address: directory } },
  };
  state.setup = {
    chain,
    indexer,
    indexerUrl,
    registering: createGhostClient({ chain, transport: http(RPC) }),
    sender: createGhostClient({ chain, transport: http(RPC), indexer: http(indexerUrl) }),
  };
});

afterAll(async () => {
  await state.setup?.indexer.close();
});

describe("publish a key bundle and get it on a local chain", () => {
  it("one Bag registers its bundle, and another Bag gets it and checks it", async () => {
    const receiver = bagOf(0x03);
    const blockNumber = await register(receiver);

    const bundle = await getBundle(setup().sender, { ghostAddress: receiver.ghostAddress });

    expect(bundle).toStrictEqual({
      ghostAddress: receiver.ghostAddress,
      keyBundle: receiver.keyBundle,
      owner: receiver.owner,
      xWingPublicKey: expect.stringMatching(/^0x[0-9a-f]{2432}$/),
      commitment: expect.stringMatching(/^0x[0-9a-f]{64}$/),
      blockNumber,
    });
  });

  it("refuses to prepare a second registration of the same Bag", async () => {
    const error = await rejectionOf(() =>
      prepareRegisterBundle(setup().registering, { bag: bagOf(0x03) }),
    );

    expect(error).toMatchObject({
      _tag: "BundleAlreadyRegisteredError",
      ghostAddress: bagOf(0x03).ghostAddress,
    });
  });

  it("GhostDirectory reverts a second registration of the same address", async () => {
    const bag = bagOf(0x21);
    const plan = await prepareRegisterBundle(setup().registering, { bag });
    await submitRegisterBundle(setup().registering, plan);

    const error = await rejectionOf(() => submitRegisterBundle(setup().registering, plan));

    expect(error).toMatchObject({
      _tag: "BundleRegistrationRejectedError",
      reason: "BundleAlreadyRegistered",
    });
  });

  it("rejects a registered bundle that an indexer gives for another address", async () => {
    const other = bagOf(0x7f);
    await register(other);
    const lying = createGhostClient({
      chain: setup().chain,
      transport: http(RPC),
      indexer: http(setup().indexerUrl, { fetch: indexerServing(other.keyBundle) }),
    });

    const error = await rejectionOf(() =>
      getBundle(lying, { ghostAddress: bagOf(0x03).ghostAddress }),
    );

    expect(error).toMatchObject({
      _tag: "KeyBundleMismatchError",
      ghostAddress: bagOf(0x03).ghostAddress,
    });
  });

  it("rejects a matching bundle that GhostDirectory does not have", async () => {
    const unregistered = bagOf(0x44);
    const lying = createGhostClient({
      chain: setup().chain,
      transport: http(RPC),
      indexer: http(setup().indexerUrl, { fetch: indexerServing(unregistered.keyBundle) }),
    });

    const error = await rejectionOf(() =>
      getBundle(lying, { ghostAddress: unregistered.ghostAddress }),
    );

    expect(error).toMatchObject({
      _tag: "BundleNotRegisteredError",
      ghostAddress: unregistered.ghostAddress,
    });
  });

  it("rejects with BundleNotFoundError for a Bag that did not register", async () => {
    const error = await rejectionOf(() =>
      getBundle(setup().sender, { ghostAddress: bagOf(0x55).ghostAddress }),
    );

    expect(error).toMatchObject({ _tag: "BundleNotFoundError" });
  });
});
