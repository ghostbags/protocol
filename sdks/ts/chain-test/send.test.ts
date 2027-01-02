import { readFileSync } from "node:fs";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { screeningDigest, sealShieldNote } from "@ghostbags/crypto";
import {
  batchSigner,
  chainSender,
  loadCryptoLibrary,
  loadRelayerConfig,
  poolCall,
  runRelayer,
  screenerKeyFromSeed,
  startIndexer,
  startPoolVerifier,
} from "@ghostbags/network";
import type {
  PendingResult,
  RunningIndexer,
  RunningPoolVerifier,
  RunningRelayer,
  SendResult,
} from "@ghostbags/network";
import {
  concatHex,
  createPublicClient,
  createTestClient,
  createWalletClient,
  decodeAbiParameters,
  encodeAbiParameters,
  http as viemHttp,
  keccak256,
  parseAbi,
} from "viem";
import type { Address, Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { foundry } from "viem/chains";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import { TEST_NODES, verifierEnv } from "../../../packages/network/test/committee-keys.ts";
import { stopped } from "../../../packages/network/test/committee-nodes.ts";
import { deployCommitteeVerifier } from "../../../packages/network/test/chain/contracts.ts";
import {
  deployScreeningPool,
  MIN_SHIELD,
  shieldFrom,
} from "../../../packages/network/test/chain/screening-pool.ts";
import type { ScreeningChain } from "../../../packages/network/test/chain/screening-pool.ts";
import { prepareSend, scanBag, submitSend } from "../src/actions/index.ts";
import type { ReadySendPlan, SendStatus } from "../src/actions/index.ts";
import { xLayerTestnet } from "../src/chains/index.ts";
import type { GhostChain } from "../src/chains/index.ts";
import {
  bagBalance,
  createGhostClient,
  fallback,
  http,
  isGhostBagsError,
  loadCrypto,
  openBag,
} from "../src/index.ts";
import type { Bag, BagState, GhostBagsError, GhostClient } from "../src/index.ts";

const RPC = process.env["LOCAL_RPC"] ?? "";
const ML_DSA_65 = "0x786c617965720000000000000000000000000100";
const RELAYER_KEY: Hex = "0x92db14e403b83dfe3df233f83dfa3a0d7096f21ca9b0d6d6b8d88b2b4ec1564e";
const SCREENER_KEY = screenerKeyFromSeed(new Uint8Array(32).fill(0x28));
const SCRATCH = join(import.meta.dirname, "..", ".vitest", "send");
const NOTE_VALUE = MIN_SHIELD - MIN_SHIELD / 1000n;
const BLINDINGS = ["11000000".repeat(12), "12000000".repeat(12)] as const;
const LAND_TIMEOUT_MS = 4000;
const WAIT_STEP_MS = 100;
const WAIT_LIMIT_MS = 30_000;

const POOL_ABI = parseAbi([
  "function noteCount() view returns (uint256)",
  "function nullifierSpent(bytes nullifier) view returns (bool)",
  "function approve(uint256[] batch, bytes signature)",
]);

const reader = createPublicClient({ chain: foundry, transport: viemHttp(RPC) });
const tester = createTestClient({ chain: foundry, mode: "anvil", transport: viemHttp(RPC) });
const wallet = createWalletClient({ chain: foundry, transport: viemHttp(RPC) });

type Setup = {
  readonly chain: ScreeningChain;
  readonly owner: Address;
  readonly deployBlock: bigint;
  readonly nodes: readonly [RunningPoolVerifier, RunningPoolVerifier, RunningPoolVerifier];
  readonly nodeUrls: readonly [string, string, string];
  readonly relayer: RunningRelayer;
  readonly indexer: RunningIndexer;
  readonly folder: string;
};

const gate = { acceptSignatures: true };
const state: { setup?: Setup } = {};

const ready = (): Setup => state.setup ?? expect.fail("The local services did not start.");

const sender = (): Bag => openBag(new Uint8Array(32).fill(0x28));

const acceptOnStub = (publicKey: Hex, signature: Hex, message: Hex): Promise<void> =>
  tester.setStorageAt({
    address: ML_DSA_65,
    index: keccak256(
      encodeAbiParameters(
        [{ type: "bytes32" }, { type: "uint256" }],
        [keccak256(concatHex([publicKey, signature, message])), 0n],
      ),
    ),
    value: `0x${"1".padStart(64, "0")}`,
  });

const throughStub =
  (send: SendResult): SendResult =>
  async (result: PendingResult) => {
    if (gate.acceptSignatures) {
      for (const signed of result.signatures) {
        await acceptOnStub(signed.publicKey, signed.signature, result.digest);
      }
    }
    return send(result);
  };

const eventually = async (check: () => Promise<boolean>, what: string): Promise<void> => {
  for (let waited = 0; waited < WAIT_LIMIT_MS; waited += WAIT_STEP_MS) {
    if (await check()) {
      return;
    }
    await sleep(WAIT_STEP_MS);
  }
  expect.fail(`Timed out: ${what}`);
};

const noteCount = (): Promise<bigint> =>
  reader.readContract({ address: ready().chain.pool, abi: POOL_ABI, functionName: "noteCount" });

const spent = (nullifier: Hex): Promise<boolean> =>
  reader.readContract({
    address: ready().chain.pool,
    abi: POOL_ABI,
    functionName: "nullifierSpent",
    args: [nullifier],
  });

const approve = async (chain: ScreeningChain, owner: Address, shieldIds: ReadonlyArray<bigint>) => {
  const batch = { chainId: 31_337n, pool: chain.pool, decision: "approve", shieldIds } as const;
  const signature = batchSigner({ key: SCREENER_KEY, chainId: batch.chainId, pool: chain.pool })(
    batch,
  ).unwrap();
  const [publicKey, mlDsaSignature] = decodeAbiParameters(
    [{ type: "bytes" }, { type: "bytes" }],
    signature,
  );
  await acceptOnStub(publicKey, mlDsaSignature, screeningDigest(batch).unwrap());
  const hash = await wallet.writeContract({
    account: owner,
    chain: foundry,
    address: chain.pool,
    abi: POOL_ABI,
    functionName: "approve",
    args: [shieldIds, signature],
  });
  expect((await reader.waitForTransactionReceipt({ hash })).status).toBe("success");
};

const startNodes = async (chain: ScreeningChain, deployBlock: bigint, folder: string) => {
  const urls = [await stopped(), await stopped(), await stopped()] as const;
  const start = async (index: 0 | 1 | 2): Promise<RunningPoolVerifier> => {
    const node = TEST_NODES[index];
    const started = await startPoolVerifier(
      verifierEnv(node, {
        VERIFIER_NODE_URLS: urls.join(","),
        VERIFIER_NONCE_FILE: join(folder, `nonce-${node.nodeId}.json`),
        VERIFIER_COSIGN_TIMEOUT_MS: "20000",
        RPC_URL: RPC,
        PORT: new URL(urls[index]).port,
        VERIFIER_POOL_ADDRESS: chain.pool,
        VERIFIER_POOL_FROM_BLOCK: deployBlock.toString(),
        VERIFIER_POLL_MS: "100",
        VERIFIER_LAND_TIMEOUT_MS: String(LAND_TIMEOUT_MS),
      }),
      { onCommit: () => undefined, onReadError: () => undefined },
    );
    return started.isOk() ? started.value : expect.fail(started.error.message);
  };
  const second = await start(1);
  const third = await start(2);
  const leader = await start(0);
  return { nodes: [leader, second, third] as const, urls };
};

const startRelayer = async (chain: ScreeningChain, feeds: readonly [string, string]) => {
  const config = loadRelayerConfig({
    RELAYER_KEY,
    RELAYER_FEED_URLS: feeds.join(","),
    RELAYER_POOL_ADDRESS: chain.pool,
    RELAYER_RETRY_MS: "50",
    RPC_URL: RPC,
    PORT: "0",
  });
  const relayerConfig = config.isOk() ? config.value : expect.fail(config.error.message);
  const send = chainSender({ rpcUrl: RPC, account: relayerConfig.account, call: poolCall });
  const relayer = await runRelayer(relayerConfig, throughStub(send), () => undefined);
  return relayer.isOk() ? relayer.value : expect.fail(relayer.error.message);
};

const startNotesIndexer = async (chain: ScreeningChain, deployBlock: bigint) => {
  const started = await startIndexer({
    RPC_URL: RPC,
    PORT: "0",
    INDEXER_DIRECTORY_ADDRESS: chain.pool,
    INDEXER_DIRECTORY_FROM_BLOCK: deployBlock.toString(),
    INDEXER_POOL_ADDRESS: chain.pool,
    INDEXER_POOL_FROM_BLOCK: deployBlock.toString(),
    INDEXER_POLL_MS: "50",
  });
  return started.isOk() ? started.value : expect.fail(started.error.message);
};

const shieldNote = (bag: Bag, messageNumber: number, blinding: string) =>
  sealShieldNote({ bag, asset: 1, value: NOTE_VALUE, messageNumber, blinding }).unwrap();

const shieldTwoNotes = async (chain: ScreeningChain, owner: Address, depositor: Address) => {
  for (const [index, blinding] of BLINDINGS.entries()) {
    const note = shieldNote(sender(), index + 1, blinding);
    await shieldFrom(RPC, chain, owner, depositor, {
      hiddenOwner: note.hiddenOwner,
      memo: note.memo,
    });
  }
};

beforeAll(async () => {
  if (RPC === "") {
    return expect.fail("Set LOCAL_RPC to the URL of a local anvil node.");
  }
  (await loadCryptoLibrary()).unwrap();
  await loadCrypto({
    wasm: readFileSync(
      createRequire(import.meta.url).resolve("@orbinum/crypto/orbinum_crypto_bg.wasm"),
    ),
  });
  const addresses = await wallet.getAddresses();
  const [owner, depositor] = [addresses[8], addresses[9]];
  if (owner === undefined || depositor === undefined) {
    return expect.fail("anvil has fewer than 10 accounts");
  }
  await tester.setBalance({ address: privateKeyToAccount(RELAYER_KEY).address, value: 10n ** 20n });
  const verifier = await deployCommitteeVerifier(RPC, [
    keccak256(TEST_NODES[0].publicKey),
    keccak256(TEST_NODES[1].publicKey),
    keccak256(TEST_NODES[2].publicKey),
  ]);
  const verifierAddress = verifier.isOk() ? verifier.value : expect.fail(verifier.error);
  const deployBlock = await reader.getBlockNumber();
  const deployed = await deployScreeningPool(
    RPC,
    owner,
    keccak256(SCREENER_KEY.publicKey),
    verifierAddress,
  );
  const chain = deployed.isOk() ? deployed.value : expect.fail(deployed.error);
  await mkdir(SCRATCH, { recursive: true });
  const folder = await mkdtemp(join(SCRATCH, "run-"));
  const { nodes, urls } = await startNodes(chain, deployBlock, folder);
  const relayer = await startRelayer(chain, [urls[0], urls[2]]);
  const indexer = await startNotesIndexer(chain, deployBlock);
  state.setup = { chain, owner, deployBlock, nodes, nodeUrls: urls, relayer, indexer, folder };
  await shieldTwoNotes(chain, owner, depositor);
  await approve(chain, owner, [1n, 2n]);
  await eventually(async () => (await noteCount()) === 2n, "the 2 shielded notes");
  return undefined;
}, 180_000);

afterAll(async () => {
  const setup = state.setup;
  if (setup !== undefined) {
    await setup.relayer.close();
    await setup.indexer.close();
    await Promise.all(setup.nodes.map((node) => node.close()));
    await rm(setup.folder, { recursive: true, force: true });
  }
}, 30_000);

const sdkClient = (): GhostClient => {
  const { chain, deployBlock, nodeUrls, indexer } = ready();
  const chainWithPool: GhostChain = {
    ...xLayerTestnet,
    id: foundry.id,
    name: "Anvil",
    contracts: { ghostPool: { address: chain.pool, blockCreated: Number(deployBlock) } },
  };
  return createGhostClient({
    chain: chainWithPool,
    transport: http(RPC),
    indexer: http(`http://127.0.0.1:${indexer.port}`),
    verifiers: fallback([http(nodeUrls[1]), http(nodeUrls[0]), http(nodeUrls[2])]),
  });
};

const scanned = async (client: GhostClient, known?: BagState): Promise<BagState> => {
  await eventually(async () => {
    const found = await scanBag(
      client,
      known === undefined ? { bag: sender() } : { bag: sender(), state: known },
    );
    return found.tree.size === Number(await noteCount());
  }, "the indexer to have every note");
  return scanBag(client, known === undefined ? { bag: sender() } : { bag: sender(), state: known });
};

const byValue = (a: bigint, b: bigint): number => (a === b ? 0 : a < b ? -1 : 1);

const rejectionOf = <Value>(run: () => Promise<Value>): Promise<GhostBagsError> =>
  run().then(
    () => expect.fail("the action should reject"),
    (error: unknown) =>
      isGhostBagsError(error) ? error : expect.fail(`not a Ghost Bags error: ${String(error)}`),
  );

const selfSend = async (
  client: GhostClient,
  known: BagState,
  amount: bigint,
): Promise<ReadySendPlan> => {
  const plan = await prepareSend(client, {
    bag: sender(),
    state: known,
    to: sender().ghostAddress,
    token: ready().chain.token,
    amount,
  });
  return plan.status === "ready" ? plan : expect.fail("the send plan has merges first");
};

describe("a private send from the SDK on a local chain", () => {
  it("lands with node 2 stopped, through the next node and the same proof", async () => {
    const client = sdkClient();
    await ready().nodes[1].close();
    const before = await scanned(client);
    const plan = await selfSend(client, before, 30_000n);
    const statuses: Array<SendStatus["status"]> = [];

    const sent = await submitSend(client, {
      ...plan,
      onStatus: (status) => statuses.push(status.status),
    });

    const receipt = await reader.getTransactionReceipt({ hash: sent.transactionHash });
    expect(receipt.status).toBe("success");
    expect(receipt.blockNumber).toBe(sent.blockNumber);
    expect(statuses.at(0)).toBe("proving");
    expect(statuses.at(-1)).toBe("landed");
    const spentInput = plan.inputs[0]?.note.nullifier ?? expect.fail("no input");
    expect(await spent(spentInput)).toBe(true);
    const after = await scanned(client, plan.state);
    expect(bagBalance(after, ready().chain.token)).toBe(
      bagBalance(before, ready().chain.token) - plan.fees.network,
    );
    expect(
      after.notes
        .filter((note) => !note.spent)
        .map((note) => note.value)
        .toSorted(byValue),
    ).toStrictEqual(
      [30_000n, NOTE_VALUE, NOTE_VALUE - 30_000n - plan.fees.network].toSorted(byValue),
    );
  }, 120_000);

  it("keeps the notes unspent while a result reverts, and spends them once when it lands later", async () => {
    const client = sdkClient();
    const before = await scanned(client);
    const plan = await selfSend(client, before, 10_000n);
    gate.acceptSignatures = false;

    const error = await rejectionOf(() => submitSend(client, { ...plan, timeoutMs: 6000 }));

    expect(error).toMatchObject({ _tag: "SendNotLandedError", status: "signed" });
    const nullifiers = plan.inputs.map((input) => input.note.nullifier);
    expect(await Promise.all(nullifiers.map(spent))).toStrictEqual(nullifiers.map(() => false));
    const unchanged = await scanned(client, plan.state);
    expect(bagBalance(unchanged, ready().chain.token)).toBe(
      bagBalance(before, ready().chain.token),
    );
    gate.acceptSignatures = true;
    const again = await rejectionOf(() => submitSend(client, plan));
    expect(again).toMatchObject({ _tag: "SendRejectedError", code: "NullifierSpent" });
    const after = await scanned(client, plan.state);
    expect(bagBalance(after, ready().chain.token)).toBe(
      bagBalance(before, ready().chain.token) - plan.fees.network,
    );
  }, 120_000);
});
