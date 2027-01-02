import { readFileSync } from "node:fs";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { sealShieldNote } from "@ghostbags/crypto";
import { loadCryptoLibrary } from "@ghostbags/network";
import type { RunningIndexer, RunningPoolVerifier, RunningRelayer } from "@ghostbags/network";
import {
  createPublicClient,
  createTestClient,
  createWalletClient,
  decodeAbiParameters,
  encodeFunctionData,
  http as viemHttp,
  keccak256,
  parseAbi,
} from "viem";
import type { Address, Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { foundry } from "viem/chains";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import { TEST_NODES } from "../../../packages/network/test/committee-keys.ts";
import { deployCommitteeVerifier } from "../../../packages/network/test/chain/contracts.ts";
import {
  deployScreeningPool,
  MIN_SHIELD,
  shieldFrom,
} from "../../../packages/network/test/chain/screening-pool.ts";
import type { ScreeningChain } from "../../../packages/network/test/chain/screening-pool.ts";
import {
  getGhostAccount,
  prepareDeployGhostAccount,
  prepareGhostAccountExecute,
  prepareUnshield,
  scanBag,
  submitDeployGhostAccount,
  submitGhostAccountExecute,
  submitUnshield,
} from "../src/actions/index.ts";
import type { GhostAccountExecutePlan } from "../src/actions/index.ts";
import { xLayerTestnet } from "../src/chains/index.ts";
import type { GhostChain } from "../src/chains/index.ts";
import { ghostAccountFactoryAbi } from "../src/contracts/ghost-account-factory-abi.ts";
import {
  createGhostClient,
  deriveAccountKey,
  fallback,
  http,
  isGhostBagsError,
  loadCrypto,
  openBag,
} from "../src/index.ts";
import type { Bag, BagState, GhostBagsError, GhostClient } from "../src/index.ts";
import {
  acceptOnStub,
  approveShields,
  eventually,
  RELAYER_KEY,
  SCREENER_KEY,
  startNodes,
  startNotesIndexer,
  startRelayer,
} from "./local-network.ts";

const RPC = process.env["LOCAL_RPC"] ?? "";
const SCRATCH = join(import.meta.dirname, "..", ".vitest", "ghost-account");
const CONTRACTS_OUT = new URL("../../../contracts/out/", import.meta.url);
const NOTE_VALUE = MIN_SHIELD - MIN_SHIELD / 1000n;
const UNSHIELD_AMOUNT = 50_000n;
const BAG_SEED = new Uint8Array(32).fill(0x34);
const RECEIVER: Address = "0x00000000000000000000000000000000000b0b34";

const TOKEN_ABI = parseAbi([
  "function balanceOf(address account) view returns (uint256)",
  "function transfer(address to, uint256 amount) returns (bool)",
]);
const POOL_ABI = parseAbi(["function noteCount() view returns (uint256)"]);

const reader = createPublicClient({ chain: foundry, transport: viemHttp(RPC) });
const tester = createTestClient({ chain: foundry, mode: "anvil", transport: viemHttp(RPC) });
const wallet = createWalletClient({ chain: foundry, transport: viemHttp(RPC) });

type Setup = {
  readonly chain: ScreeningChain;
  readonly factory: Address;
  readonly payer: Address;
  readonly deployBlock: bigint;
  readonly nodes: readonly [RunningPoolVerifier, RunningPoolVerifier, RunningPoolVerifier];
  readonly nodeUrls: readonly [string, string, string];
  readonly relayer: RunningRelayer;
  readonly indexer: RunningIndexer;
  readonly folder: string;
};

const state: { setup?: Setup; executed?: GhostAccountExecutePlan } = {};

const ready = (): Setup => state.setup ?? expect.fail("The local services did not start.");

const bag = (): Bag => openBag(BAG_SEED);

const accountKey = () => deriveAccountKey(BAG_SEED, 0);

const artifactBytecode = (file: string): Hex => {
  const text = readFileSync(new URL(file, CONTRACTS_OUT), "utf8");
  const match = /"bytecode":\{"object":"(0x[0-9a-f]+)"/.exec(text);
  return match?.[1] === undefined
    ? expect.fail(`no bytecode in ${file}`)
    : `0x${match[1].slice(2)}`;
};

const deployFactory = async (deployer: Address): Promise<Address> => {
  const hash = await wallet.deployContract({
    account: deployer,
    chain: foundry,
    abi: ghostAccountFactoryAbi,
    bytecode: artifactBytecode("GhostAccountFactory.sol/GhostAccountFactory.json"),
  });
  const receipt = await reader.waitForTransactionReceipt({ hash });
  return receipt.contractAddress ?? expect.fail("the GhostAccount factory was not deployed");
};

const tokenBalance = (account: Address): Promise<bigint> =>
  reader.readContract({
    address: ready().chain.token,
    abi: TOKEN_ABI,
    functionName: "balanceOf",
    args: [account],
  });

const noteCount = (): Promise<bigint> =>
  reader.readContract({ address: ready().chain.pool, abi: POOL_ABI, functionName: "noteCount" });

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
  const owner = (await wallet.getAddresses())[4] ?? expect.fail("anvil has fewer than 5 accounts");
  const payer = privateKeyToAccount(keccak256(BAG_SEED)).address;
  await tester.setBalance({ address: privateKeyToAccount(RELAYER_KEY).address, value: 10n ** 20n });
  await tester.setBalance({ address: payer, value: 10n ** 20n });
  await tester.impersonateAccount({ address: payer });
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
  const factory = await deployFactory(owner);
  await mkdir(SCRATCH, { recursive: true });
  const folder = await mkdtemp(join(SCRATCH, "run-"));
  const { nodes, urls } = await startNodes(RPC, chain, deployBlock, folder);
  const relayer = await startRelayer(RPC, chain, [urls[0], urls[2]], () => true);
  const indexer = await startNotesIndexer(RPC, chain, deployBlock);
  state.setup = {
    chain,
    factory,
    payer,
    deployBlock,
    nodes,
    nodeUrls: urls,
    relayer,
    indexer,
    folder,
  };
  const note = sealShieldNote({
    bag: bag(),
    asset: 1,
    value: NOTE_VALUE,
    messageNumber: 1,
    blinding: "34000000".repeat(12),
  }).unwrap();
  await shieldFrom(RPC, chain, owner, owner, { hiddenOwner: note.hiddenOwner, memo: note.memo });
  await approveShields(RPC, chain, owner, [1n]);
  await eventually(async () => (await noteCount()) === 1n, "the shielded note");
  return undefined;
}, 180_000);

afterAll(async () => {
  const setup = state.setup;
  if (setup !== undefined) {
    await tester.stopImpersonatingAccount({ address: setup.payer });
    await setup.relayer.close();
    await setup.indexer.close();
    await Promise.all(setup.nodes.map((node) => node.close()));
    await rm(setup.folder, { recursive: true, force: true });
  }
}, 30_000);

const sdkClient = (): GhostClient => {
  const { chain, factory, deployBlock, nodeUrls, indexer } = ready();
  const localChain: GhostChain = {
    ...xLayerTestnet,
    id: foundry.id,
    name: "Anvil",
    contracts: {
      ghostPool: { address: chain.pool, blockCreated: Number(deployBlock) },
      ghostAccountFactory: { address: factory },
    },
  };
  return createGhostClient({
    chain: localChain,
    transport: http(RPC),
    indexer: http(`http://127.0.0.1:${indexer.port}`),
    verifiers: fallback([http(nodeUrls[0]), http(nodeUrls[1]), http(nodeUrls[2])]),
  });
};

const scanned = async (client: GhostClient): Promise<BagState> => {
  await eventually(
    async () => (await scanBag(client, { bag: bag() })).tree.size === Number(await noteCount()),
    "the indexer to have every note",
  );
  return scanBag(client, { bag: bag() });
};

const acceptExecuteOnStub = (plan: GhostAccountExecutePlan): Promise<void> => {
  const [publicKey, mlDsaSignature] = decodeAbiParameters(
    [{ type: "bytes" }, { type: "bytes" }],
    plan.signature,
  );
  return acceptOnStub(RPC, publicKey, mlDsaSignature, plan.digest);
};

const rejectionOf = <Value>(run: () => Promise<Value>): Promise<GhostBagsError> =>
  run().then(
    () => expect.fail("the action should reject"),
    (error: unknown) =>
      isGhostBagsError(error) ? error : expect.fail(`not a Ghost Bags error: ${String(error)}`),
  );

describe("a GhostAccount on a local chain", () => {
  it("gets an unshield before it exists, and sends the tokens with execute after its deploy", async () => {
    const client = sdkClient();
    const { payer } = ready();
    const account = await getGhostAccount(client, { accountKey: accountKey() });
    expect(account).toMatchObject({ deployed: false, nonce: 0n });
    expect(await reader.getCode({ address: account.address })).toBeUndefined();

    const unshield = await prepareUnshield(client, {
      bag: bag(),
      state: await scanned(client),
      token: ready().chain.token,
      amount: UNSHIELD_AMOUNT,
      recipient: account.address,
    });
    const landed = await submitUnshield(client, unshield);
    expect((await reader.getTransactionReceipt({ hash: landed.transactionHash })).status).toBe(
      "success",
    );
    expect(await tokenBalance(account.address)).toBe(unshield.netAmount);
    expect(await reader.getCode({ address: account.address })).toBeUndefined();

    const deployPlan = await prepareDeployGhostAccount(client, {
      accountKey: accountKey(),
      account: payer,
    });
    const deployedAccount = await submitDeployGhostAccount(client, deployPlan);
    expect(deployedAccount.ghostAccount).toBe(account.address);
    expect(await getGhostAccount(client, { accountKey: accountKey() })).toMatchObject({
      deployed: true,
      nonce: 0n,
    });

    const executePlan = await prepareGhostAccountExecute(client, {
      accountKey: accountKey(),
      to: ready().chain.token,
      data: encodeFunctionData({
        abi: TOKEN_ABI,
        functionName: "transfer",
        args: [RECEIVER, unshield.netAmount],
      }),
      account: payer,
    });
    await acceptExecuteOnStub(executePlan);
    const executed = await submitGhostAccountExecute(client, executePlan);

    expect(executed.nonce).toBe(0n);
    expect(await tokenBalance(RECEIVER)).toBe(unshield.netAmount);
    expect(await tokenBalance(account.address)).toBe(0n);
    expect((await getGhostAccount(client, { accountKey: accountKey() })).nonce).toBe(1n);
    state.executed = executePlan;
  }, 180_000);

  it("refuses a second deploy and a replayed execute before it sends a transaction", async () => {
    const client = sdkClient();
    const executePlan = state.executed ?? expect.fail("the first test did not execute a call");

    const deployError = await rejectionOf(() =>
      prepareDeployGhostAccount(client, { accountKey: accountKey() }),
    );
    const replayError = await rejectionOf(() => submitGhostAccountExecute(client, executePlan));

    expect(deployError._tag).toBe("GhostAccountAlreadyDeployedError");
    expect(replayError).toMatchObject({ _tag: "GhostAccountRejectedError", reason: "WrongNonce" });
  });

  it("refuses an execute whose call was changed after signing", async () => {
    const client = sdkClient();
    const signed = await prepareGhostAccountExecute(client, {
      accountKey: accountKey(),
      to: ready().chain.token,
      data: encodeFunctionData({ abi: TOKEN_ABI, functionName: "transfer", args: [RECEIVER, 0n] }),
      account: ready().payer,
    });
    await acceptExecuteOnStub(signed);
    const changed = { ...signed, call: { ...signed.call, to: RECEIVER } };

    const error = await rejectionOf(() => submitGhostAccountExecute(client, changed));

    expect(error).toMatchObject({ _tag: "GhostAccountRejectedError", reason: "InvalidSignature" });
  });
});
