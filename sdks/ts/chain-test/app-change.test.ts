import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { startIndexer } from "@ghostbags/network";
import type { RunningIndexer } from "@ghostbags/network";
import {
  bytesToHex,
  concatHex,
  createPublicClient,
  createTestClient,
  createWalletClient,
  encodeAbiParameters,
  getAddress,
  hexToBytes,
  http as viemHttp,
  keccak256,
  parseAbi,
} from "viem";
import type { Address, Hex } from "viem";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import {
  getApp,
  getAppEarnings,
  prepareAppChange,
  prepareRegisterApp,
  prepareShield,
  submitAppChange,
  submitRegisterApp,
  submitShield,
} from "../src/actions/index.ts";
import type { AppChangePlan } from "../src/actions/index.ts";
import { xLayerTestnet } from "../src/chains/index.ts";
import type { GhostChain } from "../src/chains/index.ts";
import {
  createGhostClient,
  deriveAppKey,
  http,
  isGhostBagsError,
  loadCrypto,
  openBag,
  signWithAppKey,
} from "../src/index.ts";
import type { GhostBagsError, GhostClient } from "../src/index.ts";
import { emptyBagState } from "../test/empty-bag-state.ts";

const RPC = process.env["LOCAL_RPC"] ?? "";
const ML_DSA_65 = "0x786c617965720000000000000000000000000100";
const CONTRACTS_OUT = new URL("../../../contracts/out/", import.meta.url);
const MIN_SHIELD = 100_000n;
const shieldBag = () => openBag(new Uint8Array(32).fill(0x06));
const SCREENER_PUBLIC_KEY: Hex = `0x${"5c".repeat(1952)}`;
const SCREENER_SIGNATURE: Hex = `0x${"5d".repeat(3309)}`;
const APP_SEED = new Uint8Array(32).fill(0x0b);
const DAY = 86_400;

const poolAbi = parseAbi([
  "function screeningDigest(uint8 decision, uint256[] batch) view returns (bytes32)",
  "function approve(uint256[] batch, bytes signature)",
]);
const tokenAbi = parseAbi([
  "function mint(address to, uint256 amount)",
  "function balanceOf(address account) view returns (uint256)",
]);

const artifactCode = (file: string, field: "bytecode" | "deployedBytecode"): Hex => {
  const text = readFileSync(new URL(file, CONTRACTS_OUT), "utf8");
  const match = new RegExp(`"${field}":\\{"object":"(0x[0-9a-f]+)"`).exec(text);
  return match?.[1] === undefined
    ? expect.fail(`no ${field} in ${file}`)
    : `0x${match[1].slice(2)}`;
};

const anvilChain = { ...xLayerTestnet, id: 31_337, name: "Anvil", testnet: true } as const;
const testClient = createTestClient({ chain: anvilChain, mode: "anvil", transport: viemHttp(RPC) });
const publicClient = createPublicClient({ chain: anvilChain, transport: viemHttp(RPC) });
const walletClient = createWalletClient({ chain: anvilChain, transport: viemHttp(RPC) });

const deploy = async (account: Address, file: string, constructorArgs: Hex): Promise<Address> => {
  const hash = await walletClient.sendTransaction({
    account,
    data: concatHex([artifactCode(file, "bytecode"), constructorArgs]),
  });
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  return getAddress(receipt.contractAddress ?? expect.fail(`${file} was not deployed`));
};

type Signed = { readonly publicKey: Hex; readonly signature: Hex; readonly digest: Hex };

const acceptInStub = (signed: Signed): Promise<void> =>
  testClient.setStorageAt({
    address: ML_DSA_65,
    index: keccak256(
      encodeAbiParameters(
        [{ type: "bytes32" }, { type: "uint256" }],
        [keccak256(concatHex([signed.publicKey, signed.signature, signed.digest])), 0n],
      ),
    ),
    value: `0x${"1".padStart(64, "0")}`,
  });

const rejectionOf = <Value>(run: () => Promise<Value>): Promise<GhostBagsError> =>
  run().then(
    () => expect.fail("the action should reject"),
    (error: unknown) =>
      isGhostBagsError(error) ? error : expect.fail(`not a Ghost Bags error: ${String(error)}`),
  );

const poolSettings = (token: Address, owner: Address): Hex =>
  encodeAbiParameters(
    [
      { type: "address[]" },
      { type: "uint64" },
      { type: "uint64" },
      { type: "uint64" },
      { type: "uint16" },
      { type: "bool" },
      {
        type: "tuple",
        components: [
          { name: "screenerKeyHash", type: "bytes32" },
          { name: "refundDelay", type: "uint32" },
          { name: "protocolFeeRecipient", type: "address" },
        ],
      },
    ],
    [
      [token],
      MIN_SHIELD,
      100_000_000n,
      5_000_000_000n,
      10,
      false,
      {
        screenerKeyHash: keccak256(SCREENER_PUBLIC_KEY),
        refundDelay: DAY,
        protocolFeeRecipient: owner,
      },
    ],
  );

type Setup = {
  readonly client: GhostClient;
  readonly appId: number;
  readonly pool: Address;
  readonly token: Address;
  readonly holder: Address;
  readonly newRecipient: Address;
  readonly owner: Address;
  readonly indexer: RunningIndexer;
};

const startShieldIndexer = async (pool: Address): Promise<RunningIndexer> => {
  const started = await startIndexer({
    RPC_URL: RPC,
    PORT: "0",
    INDEXER_DIRECTORY_ADDRESS: pool,
    INDEXER_DIRECTORY_FROM_BLOCK: "0",
    INDEXER_POOL_ADDRESS: pool,
    INDEXER_POOL_FROM_BLOCK: "0",
    INDEXER_POLL_MS: "20",
  });
  return started.isOk() ? started.value : expect.fail(started.error.message);
};

const submitAccepted = async (client: GhostClient, plan: AppChangePlan) => {
  await acceptInStub(plan);
  return submitAppChange(client, plan);
};

describe("App fee changes and earnings on a local chain", () => {
  const state: { setup?: Setup } = {};

  beforeAll(async () => {
    expect(RPC, "set LOCAL_RPC to the URL of an anvil node").not.toBe("");
    const require = createRequire(import.meta.url);
    await loadCrypto({
      wasm: readFileSync(require.resolve("@orbinum/crypto/orbinum_crypto_bg.wasm")),
    });
    const [, , , , , deployer, holder, second] = await walletClient.getAddresses();
    const owner = deployer ?? expect.fail("anvil has fewer than 6 accounts");
    const user = holder ?? expect.fail("anvil has fewer than 7 accounts");
    const newRecipient = second ?? expect.fail("anvil has fewer than 8 accounts");
    await testClient.setCode({
      address: ML_DSA_65,
      bytecode: artifactCode("PrecompileStub.sol/PrecompileStub.json", "deployedBytecode"),
    });
    const token = await deploy(owner, "TestToken.sol/TestToken.json", "0x");
    const ghostPass = await deploy(owner, "GhostPass.sol/GhostPass.json", "0x");
    const settings = await deploy(
      owner,
      "FixedPoolSettings.sol/FixedPoolSettings.json",
      poolSettings(token, owner),
    );
    const pool = await deploy(
      owner,
      "GhostPool.sol/GhostPool.json",
      encodeAbiParameters(
        [{ type: "address" }, { type: "address" }, { type: "address" }],
        [settings, ghostPass, ghostPass],
      ),
    );
    const poolCreated = await publicClient.getBlockNumber();
    const chain: GhostChain = {
      ...anvilChain,
      contracts: {
        ...anvilChain.contracts,
        ghostPass: { address: ghostPass },
        ghostPool: { address: pool, blockCreated: Number(poolCreated) },
      },
    };
    const registering = createGhostClient({ chain, transport: http(RPC) });
    const registration = await prepareRegisterApp(registering, {
      appKey: deriveAppKey(APP_SEED, 0),
      account: user,
      name: "Fee Wallet",
      feeRecipient: user,
      feeBps: 30,
    });
    await acceptInStub(registration);
    const { appId } = await submitRegisterApp(registering, registration);
    const minted = await walletClient.writeContract({
      account: owner,
      address: token,
      abi: tokenAbi,
      functionName: "mint",
      args: [user, 1_000_000_000n],
    });
    await publicClient.waitForTransactionReceipt({ hash: minted });
    const indexer = await startShieldIndexer(pool);
    state.setup = {
      client: createGhostClient({
        chain,
        appId,
        transport: http(RPC),
        indexer: http(`http://127.0.0.1:${indexer.port}`),
      }),
      appId,
      pool,
      token,
      holder: user,
      newRecipient,
      owner,
      indexer,
    };
  });

  afterAll(async () => {
    await state.setup?.indexer.close();
  });

  const setup = (): Setup => state.setup ?? expect.fail("no setup");

  it("uses a fee decrease at once", async () => {
    const { client, appId, holder } = setup();
    const plan = await prepareAppChange(client, {
      appKey: deriveAppKey(APP_SEED, 0),
      appId,
      feeBps: 10,
      account: holder,
    });

    const changed = await submitAccepted(client, plan);

    expect(plan).toMatchObject({ nonce: 1n, feeTiming: "now", feeRecipient: holder });
    const block = await publicClient.getBlock({ blockNumber: changed.blockNumber });
    expect(changed).toMatchObject({
      appId,
      nonce: 1n,
      feeBps: 10,
      feeEffectiveAt: block.timestamp,
    });
    await expect(getApp(client, { appId })).resolves.toMatchObject({
      feeBps: 10,
      nonce: 2n,
      pendingFeeIncrease: undefined,
    });
  });

  it("refuses a replayed change before it sends a transaction", async () => {
    const { client, appId, holder } = setup();
    const replayed = await prepareAppChange(client, {
      appKey: deriveAppKey(APP_SEED, 0),
      appId,
      feeBps: 10,
      account: holder,
    });
    await submitAccepted(client, replayed);
    const sent = await publicClient.getTransactionCount({ address: holder });

    const error = await rejectionOf(() => submitAppChange(client, replayed));

    expect(error).toMatchObject({ _tag: "AppChangeRejectedError", reason: "WrongNonce" });
    await expect(publicClient.getTransactionCount({ address: holder })).resolves.toBe(sent);
  });

  it("refuses a change signed by another key, also from the holder wallet", async () => {
    const { client, appId, holder } = setup();
    const otherKey = deriveAppKey(APP_SEED, 1);
    const plan = await prepareAppChange(client, {
      appKey: deriveAppKey(APP_SEED, 0),
      appId,
      feeBps: 0,
      account: holder,
    });
    const forged: AppChangePlan = {
      ...plan,
      publicKey: bytesToHex(otherKey.publicKey),
      signature: bytesToHex(signWithAppKey(otherKey, hexToBytes(plan.digest)).signature),
    };
    await acceptInStub(forged);

    const prepared = await rejectionOf(() =>
      prepareAppChange(client, { appKey: otherKey, appId, feeBps: 0 }),
    );
    const submitted = await rejectionOf(() => submitAppChange(client, forged));

    expect(prepared).toMatchObject({ _tag: "WrongAppKeyError", appId });
    expect(submitted).toMatchObject({ _tag: "AppChangeRejectedError", reason: "WrongAppKey" });
  });

  it("does not use a fee increase before 24 hours, and moves the fee recipient at once", async () => {
    const { client, appId, pool, holder, newRecipient, token } = setup();
    const plan = await prepareAppChange(client, {
      appKey: deriveAppKey(APP_SEED, 0),
      appId,
      feeBps: 20,
      feeRecipient: newRecipient,
      account: holder,
    });

    const changed = await submitAccepted(client, plan);

    const block = await publicClient.getBlock({ blockNumber: changed.blockNumber });
    expect(plan.feeTiming).toBe("after24Hours");
    expect(changed.feeEffectiveAt).toBe(block.timestamp + BigInt(DAY));
    await expect(getApp(client, { appId })).resolves.toMatchObject({
      feeBps: 10,
      feeRecipient: newRecipient,
      pendingFeeIncrease: { feeBps: 20, effectiveAt: block.timestamp + BigInt(DAY) },
    });
    const shield = await prepareShield(client, {
      bag: shieldBag(),
      state: emptyBagState(client.chain.id, pool, shieldBag()),
      token,
      amount: MIN_SHIELD,
    });
    expect(shield.appFeeBps).toBe(10);
  });

  it("uses the fee increase after 24 hours", async () => {
    const { client, appId } = setup();

    await testClient.increaseTime({ seconds: DAY });
    await testClient.mine({ blocks: 1 });

    await expect(getApp(client, { appId })).resolves.toMatchObject({
      feeBps: 20,
      pendingFeeIncrease: undefined,
    });
  });

  it("reads the App fee of one approved Shield as earnings, with no user address", async () => {
    const { client, appId, pool, token, holder, newRecipient, owner } = setup();
    const plan = await prepareShield(client, {
      bag: shieldBag(),
      state: emptyBagState(client.chain.id, pool, shieldBag()),
      token,
      amount: MIN_SHIELD,
      account: holder,
    });
    const { shieldId } = await submitShield(client, plan);
    const digest = await publicClient.readContract({
      address: pool,
      abi: poolAbi,
      functionName: "screeningDigest",
      args: [1, [shieldId]],
    });
    await acceptInStub({ publicKey: SCREENER_PUBLIC_KEY, signature: SCREENER_SIGNATURE, digest });
    const approved = await walletClient.writeContract({
      account: owner,
      address: pool,
      abi: poolAbi,
      functionName: "approve",
      args: [
        [shieldId],
        encodeAbiParameters(
          [{ type: "bytes" }, { type: "bytes" }],
          [SCREENER_PUBLIC_KEY, SCREENER_SIGNATURE],
        ),
      ],
    });
    await publicClient.waitForTransactionReceipt({ hash: approved });

    const earnings = await getAppEarnings(client, { appId });

    expect(plan.appFee).toBe(200n);
    expect(earnings.earnings).toStrictEqual([{ token, amount: 200n }]);
    expect(earnings.earnings.map((earned) => Object.keys(earned))).toStrictEqual([
      ["token", "amount"],
    ]);
    await expect(
      publicClient.readContract({
        address: token,
        abi: tokenAbi,
        functionName: "balanceOf",
        args: [newRecipient],
      }),
    ).resolves.toBe(200n);
  });
});
