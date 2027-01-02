import { readFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { parseBundleCommitmentVectors } from "@ghostbags/crypto";
import type { BundleCommitmentVector } from "@ghostbags/crypto";
import type { Address, Hash } from "viem";
import {
  BaseError,
  ContractFunctionRevertedError,
  createPublicClient,
  createTestClient,
  createWalletClient,
  http,
  parseAbi,
} from "viem";
import { foundry } from "viem/chains";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import type { RunningIndexer } from "../../src/index.ts";
import { startIndexer } from "../../src/index.ts";
import type { Anvil } from "./anvil.ts";
import { anvilPort, startAnvil } from "./anvil.ts";
import { readArtifact } from "./contracts.ts";

const DIRECTORY_ABI = parseAbi([
  "function registerBundle(bytes keyBundle) returns (bytes32)",
  "function registeredBlock(bytes32 commitment) view returns (uint256)",
  "error BundleAlreadyRegistered(bytes32 commitment, uint256 blockNumber)",
]);

const vectors = parseBundleCommitmentVectors(
  readFileSync(new URL("../../../../vectors/bundle-commitments.json", import.meta.url), "utf8"),
).match({
  ok: (parsed) => parsed,
  err: (error) => expect.fail(error.message),
});

const vectorAt = (index: number): BundleCommitmentVector =>
  vectors[index] ?? expect.fail(`no bundle commitment vector ${index}`);

type Setup = {
  readonly anvil: Anvil;
  readonly account: Address;
  readonly directory: Address;
  readonly deployBlock: bigint;
};

let setup: Setup | undefined;
let indexer: RunningIndexer | undefined;

const ready = (): Setup => setup ?? expect.fail("The local chain did not start.");

const clients = (rpcUrl: string) => ({
  public: createPublicClient({ chain: foundry, transport: http(rpcUrl) }),
  wallet: createWalletClient({ chain: foundry, transport: http(rpcUrl) }),
});

const deployDirectory = async (anvil: Anvil): Promise<Setup> => {
  const artifact = await readArtifact("GhostDirectory.sol", "GhostDirectory");
  if (artifact.isErr()) {
    return expect.fail(artifact.error);
  }
  const { public: reader, wallet } = clients(anvil.rpcUrl);
  const [account] = await wallet.getAddresses();
  if (account === undefined) {
    return expect.fail("anvil has no unlocked account.");
  }
  const hash = await wallet.deployContract({
    account,
    abi: DIRECTORY_ABI,
    bytecode: artifact.value.bytecode.object,
  });
  const receipt = await reader.waitForTransactionReceipt({ hash });
  return receipt.contractAddress === null || receipt.contractAddress === undefined
    ? expect.fail("GhostDirectory was not deployed.")
    : { anvil, account, directory: receipt.contractAddress, deployBlock: receipt.blockNumber };
};

const register = async (vector: BundleCommitmentVector): Promise<{ hash: Hash; block: bigint }> => {
  const { anvil, account, directory } = ready();
  const { public: reader, wallet } = clients(anvil.rpcUrl);
  const hash = await wallet.writeContract({
    account,
    chain: foundry,
    address: directory,
    abi: DIRECTORY_ABI,
    functionName: "registerBundle",
    args: [vector.keyBundle],
  });
  const receipt = await reader.waitForTransactionReceipt({ hash });
  expect(receipt.status).toBe("success");
  return { hash, block: receipt.blockNumber };
};

const mineEmptyBlocks = (blocks: number): Promise<void> =>
  createTestClient({ chain: foundry, mode: "anvil", transport: http(ready().anvil.rpcUrl) }).mine({
    blocks,
  });

const runningIndexer = (): RunningIndexer => indexer ?? expect.fail("The indexer did not start.");

const waitForBlock = async (block: bigint): Promise<void> => {
  for (let attempt = 0; attempt < 200; attempt++) {
    const last = runningIndexer().directoryBlock();
    if (last !== undefined && last >= block) {
      return;
    }
    await sleep(25);
  }
  expect.fail(`The indexer did not read block ${block}.`);
};

const getBundle = (ghostAddress: string) =>
  fetch(`http://127.0.0.1:${runningIndexer().port}/bundle/${ghostAddress}`);

beforeAll(async () => {
  const port = anvilPort();
  if (port === undefined) {
    return expect.fail("Set ANVIL_PORT to a free port for the local chain.");
  }
  const anvil = await startAnvil(port);
  if (anvil.isErr()) {
    return expect.fail(anvil.error);
  }
  setup = await deployDirectory(anvil.value);
  const started = await startIndexer({
    RPC_URL: anvil.value.rpcUrl,
    PORT: "0",
    INDEXER_DIRECTORY_ADDRESS: setup.directory,
    INDEXER_DIRECTORY_FROM_BLOCK: setup.deployBlock.toString(),
    INDEXER_LOG_RANGE: "2",
    INDEXER_POLL_MS: "20",
  });
  indexer = started.isOk() ? started.value : expect.fail(started.error.message);
  return undefined;
}, 30_000);

afterAll(async () => {
  await indexer?.close();
  await setup?.anvil.stop();
});

describe("the indexer on a local chain", () => {
  it("serves a bundle after GhostDirectory registers it", async () => {
    const vector = vectorAt(0);
    const { hash, block } = await register(vector);
    await waitForBlock(block);

    const response = await getBundle(vector.ghostAddress);

    expect(response.status).toBe(200);
    expect(await response.json()).toStrictEqual({
      ghostAddress: vector.ghostAddress,
      keyBundle: vector.keyBundle,
      commitment: vector.commitment,
      blockNumber: block.toString(),
      transactionHash: hash,
    });
  });

  it("finds a bundle that was registered several log ranges later", async () => {
    const vector = vectorAt(1);
    await mineEmptyBlocks(7);
    const { block } = await register(vector);
    await waitForBlock(block);

    expect((await getBundle(vector.ghostAddress)).status).toBe(200);
    expect((await getBundle(vectorAt(0).ghostAddress)).status).toBe(200);
  });

  it("answers 404 for an address that is not registered", async () => {
    const { public: reader } = clients(ready().anvil.rpcUrl);
    await waitForBlock(await reader.getBlockNumber());

    expect((await getBundle(vectorAt(2).ghostAddress)).status).toBe(404);
  });

  it("GhostDirectory refuses a second registration of the same address", async () => {
    const { anvil, account, directory } = ready();
    const failure: unknown = await clients(anvil.rpcUrl)
      .public.simulateContract({
        account,
        address: directory,
        abi: DIRECTORY_ABI,
        functionName: "registerBundle",
        args: [vectorAt(0).keyBundle],
      })
      .then(
        () => expect.fail("the second registration should revert"),
        (error: unknown) => error,
      );
    const reverted =
      failure instanceof BaseError
        ? failure.walk((inner) => inner instanceof ContractFunctionRevertedError)
        : null;

    expect(reverted instanceof ContractFunctionRevertedError && reverted.data?.errorName).toBe(
      "BundleAlreadyRegistered",
    );
  });
});
