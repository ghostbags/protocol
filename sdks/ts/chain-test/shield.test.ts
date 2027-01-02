import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { setTimeout as sleep } from "node:timers/promises";
import { startIndexer } from "@ghostbags/network";
import type { RunningIndexer } from "@ghostbags/network";
import { hiddenOwner, openTagged } from "@orbinum/crypto";
import {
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
  toHex,
} from "viem";
import type { Address, Hex } from "viem";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import {
  getShieldStatus,
  prepareRefund,
  prepareRegisterApp,
  prepareShield,
  submitRefund,
  submitRegisterApp,
  submitShield,
} from "../src/actions/index.ts";
import type { RegisterAppPlan, ShieldPlan } from "../src/actions/index.ts";
import { xLayerTestnet } from "../src/chains/index.ts";
import type { GhostChain } from "../src/chains/index.ts";
import {
  createGhostClient,
  deriveAppKey,
  http,
  isGhostBagsError,
  loadCrypto,
  openBag,
} from "../src/index.ts";
import type { Bag, BagState, GhostBagsError, GhostClient } from "../src/index.ts";
import { emptyBagState } from "../test/empty-bag-state.ts";

const RPC = process.env["LOCAL_RPC"] ?? "";
const ML_DSA_65 = "0x786c617965720000000000000000000000000100";
const CONTRACTS_OUT = new URL("../../../contracts/out/", import.meta.url);
const MIN_SHIELD = 100_000n;
const MAX_SHIELD = 100_000_000n;
const POOL_CAP = 5_000_000_000n;
const PROTOCOL_FEE_BPS = 10;
const APP_FEE_BPS = 30;
const SCREENER_KEY_HASH = keccak256(toHex("screener"));
const REFUND_DELAY = 86_400;

const stateOf = (client: GhostClient, pool: Address, bag: Bag): BagState =>
  emptyBagState(client.chain.id, pool, bag);

const poolAbi = parseAbi([
  "function getShield(uint256 shieldId) view returns ((address depositor, uint40 queuedAt, uint8 status, uint16 protocolFeeBps, uint16 appFeeBps, address token, uint64 amount, uint32 asset, uint256 appId))",
]);
const shieldCountAbi = parseAbi(["function shieldCount() view returns (uint256)"]);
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

const acceptInStub = (plan: RegisterAppPlan): Promise<void> =>
  testClient.setStorageAt({
    address: ML_DSA_65,
    index: keccak256(
      encodeAbiParameters(
        [{ type: "bytes32" }, { type: "uint256" }],
        [keccak256(concatHex([plan.publicKey, plan.signature, plan.digest])), 0n],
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

type OpenedNote = { readonly value: string; readonly asset: number; readonly blinding: string };

const isOpenedNote = (value: unknown): value is OpenedNote =>
  typeof value === "object" &&
  value !== null &&
  "value" in value &&
  typeof value.value === "string" &&
  "asset" in value &&
  typeof value.asset === "number" &&
  "blinding" in value &&
  typeof value.blinding === "string";

const openedNote = (bag: Bag, plan: ShieldPlan, messageNumber: number): OpenedNote | undefined => {
  const opened = openTagged(bag.selfChannel, messageNumber, hexToBytes(plan.memo));
  const note: unknown = opened === undefined ? undefined : JSON.parse(opened);
  return isOpenedNote(note) ? note : undefined;
};

type Setup = {
  readonly client: GhostClient;
  readonly pool: Address;
  readonly token: Address;
  readonly holder: Address;
  readonly bag: Bag;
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

const shieldsIndexed = async (indexer: RunningIndexer, count: number): Promise<void> => {
  for (let attempt = 0; attempt < 200; attempt++) {
    if ((indexer.shieldMemos()?.memos.length ?? 0) >= count) {
      return;
    }
    await sleep(25);
  }
  expect.fail(`The indexer did not read ${count} queued shields.`);
};

describe("shield into the queue on a local chain", () => {
  const state: { setup?: Setup } = {};

  beforeAll(async () => {
    expect(RPC, "set LOCAL_RPC to the URL of an anvil node").not.toBe("");
    const require = createRequire(import.meta.url);
    await loadCrypto({
      wasm: readFileSync(require.resolve("@orbinum/crypto/orbinum_crypto_bg.wasm")),
    });
    const [, , deployer, holder] = await walletClient.getAddresses();
    const owner = deployer ?? expect.fail("anvil has fewer than 3 accounts");
    const user = holder ?? expect.fail("anvil has fewer than 4 accounts");
    await testClient.setCode({
      address: ML_DSA_65,
      bytecode: artifactCode("PrecompileStub.sol/PrecompileStub.json", "deployedBytecode"),
    });
    const token = await deploy(owner, "TestToken.sol/TestToken.json", "0x");
    const ghostPass = await deploy(owner, "GhostPass.sol/GhostPass.json", "0x");
    const settings = await deploy(
      owner,
      "FixedPoolSettings.sol/FixedPoolSettings.json",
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
          MAX_SHIELD,
          POOL_CAP,
          PROTOCOL_FEE_BPS,
          false,
          {
            screenerKeyHash: SCREENER_KEY_HASH,
            refundDelay: REFUND_DELAY,
            protocolFeeRecipient: owner,
          },
        ],
      ),
    );
    const pool = await deploy(
      owner,
      "GhostPool.sol/GhostPool.json",
      encodeAbiParameters(
        [{ type: "address" }, { type: "address" }, { type: "address" }],
        [settings, ghostPass, ghostPass],
      ),
    );
    const chain: GhostChain = {
      ...anvilChain,
      contracts: {
        ...anvilChain.contracts,
        ghostPass: { address: ghostPass },
        ghostPool: { address: pool },
      },
    };
    const registering = createGhostClient({ chain, transport: http(RPC) });
    const plan = await prepareRegisterApp(registering, {
      appKey: deriveAppKey(new Uint8Array(32).fill(0x0a), 0),
      account: user,
      name: "Shield Wallet",
      feeRecipient: user,
      feeBps: APP_FEE_BPS,
    });
    await acceptInStub(plan);
    const { appId } = await submitRegisterApp(registering, plan);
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
      pool,
      token,
      holder: user,
      bag: openBag(new Uint8Array(32).fill(0x05)),
      indexer,
    };
  });

  afterAll(async () => {
    await state.setup?.indexer.close();
  });

  const setup = (): Setup => state.setup ?? expect.fail("no setup");

  it("prepares a shield of 0.1 with the Protocol fee and the App fee of that moment", async () => {
    const { client, pool, token, bag } = setup();

    const plan = await prepareShield(client, {
      bag,
      state: stateOf(client, pool, bag),
      token,
      amount: MIN_SHIELD,
    });

    expect(plan).toMatchObject({
      pool,
      token,
      amount: MIN_SHIELD,
      asset: 1,
      appId: 1,
      protocolFeeBps: PROTOCOL_FEE_BPS,
      appFeeBps: APP_FEE_BPS,
      maxAppFeeBps: APP_FEE_BPS,
      protocolFee: 100n,
      appFee: 300n,
      netAmount: 99_600n,
    });
    expect(hexToBytes(plan.memo)).toHaveLength(101);
    const note = openedNote(bag, plan, 1);
    expect(note).toMatchObject({ value: "99600", asset: 1 });
    expect(plan.hiddenOwner).toBe(`0x${hiddenOwner(bag.owner, note?.blinding ?? "")}`);
  });

  it("submits the plan with the wallet, and the Shield waits in the queue", async () => {
    const { client, pool, token, holder, bag } = setup();
    const plan = await prepareShield(client, {
      bag,
      state: stateOf(client, pool, bag),
      token,
      amount: MIN_SHIELD,
      account: holder,
    });

    const shielded = await submitShield(client, plan);

    expect(shielded.shieldId).toBe(1n);
    expect(shielded.transactionHash).toMatch(/^0x[0-9a-f]{64}$/);
    expect(shielded.approvalTransactionHash).toMatch(/^0x[0-9a-f]{64}$/);
    await expect(
      publicClient.readContract({
        address: token,
        abi: tokenAbi,
        functionName: "balanceOf",
        args: [pool],
      }),
    ).resolves.toBe(MIN_SHIELD);
    await expect(
      publicClient.readContract({
        address: pool,
        abi: poolAbi,
        functionName: "getShield",
        args: [1n],
      }),
    ).resolves.toMatchObject({
      depositor: holder,
      status: 1,
      token,
      amount: MIN_SHIELD,
      asset: 1,
      appId: 1n,
      protocolFeeBps: PROTOCOL_FEE_BPS,
      appFeeBps: APP_FEE_BPS,
    });
  });

  it("gives the next Shield of the same Bag the next message number of its self channel", async () => {
    const { client, pool, token, holder, bag, indexer } = setup();
    await shieldsIndexed(indexer, 1);

    const plan = await prepareShield(client, {
      bag,
      state: stateOf(client, pool, bag),
      token,
      amount: MAX_SHIELD,
      account: holder,
    });
    const shielded = await submitShield(client, plan);

    expect(shielded.shieldId).toBe(2n);
    expect(shielded.approvalTransactionHash).toMatch(/^0x[0-9a-f]{64}$/);
    expect(openedNote(bag, plan, 1)).toBeUndefined();
    expect(openedNote(bag, plan, 2)).toMatchObject({ value: "99600000", asset: 1 });
    expect(plan.state.channels.self.nextMessage).toBe(3);
    expect(plan.state.shieldMemos?.next).toBe(2n);
  });

  it("starts after the self-channel messages of the Bag state, which can hold change notes", async () => {
    const { client, pool, token, holder, bag } = setup();
    const bagState: BagState = emptyBagState(client.chain.id, pool, bag, 9);

    const plan = await prepareShield(client, {
      bag,
      state: bagState,
      token,
      amount: MIN_SHIELD,
      account: holder,
    });

    expect(openedNote(bag, plan, 3)).toBeUndefined();
    expect(openedNote(bag, plan, 9)).toMatchObject({ value: "99600", asset: 1 });
  });

  it("shows a queued Shield as waiting and an unknown shield id as not found", async () => {
    const { client } = setup();

    await expect(getShieldStatus(client, { shieldId: 1n })).resolves.toStrictEqual({
      shieldId: 1n,
      status: "waiting",
    });
    const error = await rejectionOf(() => getShieldStatus(client, { shieldId: 99n }));
    expect(error).toMatchObject({ _tag: "ShieldNotFoundError", shieldId: 99n });
  });

  it("refuses an amount below the minimum before any transaction", async () => {
    const { client, pool, token, holder, bag } = setup();
    const sent = await publicClient.getTransactionCount({ address: holder });

    const error = await rejectionOf(() =>
      prepareShield(client, {
        bag,
        state: stateOf(client, pool, bag),
        token,
        amount: MIN_SHIELD - 1n,
      }),
    );

    expect(error).toMatchObject({ _tag: "ShieldRejectedError", reason: "ShieldTooSmall" });
    await expect(publicClient.getTransactionCount({ address: holder })).resolves.toBe(sent);
  });

  it("refuses a token that the Pool does not list", async () => {
    const { client, pool, bag } = setup();

    const error = await rejectionOf(() =>
      prepareShield(client, {
        bag,
        state: stateOf(client, pool, bag),
        token: pool,
        amount: MIN_SHIELD,
      }),
    );

    expect(error).toMatchObject({ _tag: "ShieldRejectedError", reason: "TokenNotApproved" });
  });

  it("refuses a Refund before the refund delay, with the time it opens", async () => {
    const { client, pool, token, holder, bag } = setup();
    const plan = await prepareShield(client, {
      bag,
      state: stateOf(client, pool, bag),
      token,
      amount: MIN_SHIELD,
      account: holder,
    });
    const { shieldId } = await submitShield(client, plan);
    const queued = await publicClient.readContract({
      address: pool,
      abi: poolAbi,
      functionName: "getShield",
      args: [shieldId],
    });

    const error = await rejectionOf(() => prepareRefund(client, { shieldId, account: holder }));

    expect(error).toMatchObject({
      _tag: "RefundNotAvailableError",
      shieldId,
      availableAt: BigInt(queued.queuedAt) + BigInt(REFUND_DELAY),
    });
  });

  it("refunds the whole Shield to the depositor after the refund delay", async () => {
    const { client, pool, token, holder } = setup();
    const shieldId = await publicClient.readContract({
      address: pool,
      abi: shieldCountAbi,
      functionName: "shieldCount",
    });
    const before = await publicClient.readContract({
      address: token,
      abi: tokenAbi,
      functionName: "balanceOf",
      args: [holder],
    });
    await testClient.increaseTime({ seconds: REFUND_DELAY });
    await testClient.mine({ blocks: 1 });

    const plan = await prepareRefund(client, { shieldId, account: holder });
    const refunded = await submitRefund(client, plan);

    expect(plan).toMatchObject({ shieldId, account: holder, token, amount: MIN_SHIELD });
    expect(refunded).toMatchObject({ shieldId, amount: MIN_SHIELD });
    await expect(
      publicClient.readContract({
        address: token,
        abi: tokenAbi,
        functionName: "balanceOf",
        args: [holder],
      }),
    ).resolves.toBe(before + MIN_SHIELD);
    await expect(getShieldStatus(client, { shieldId })).resolves.toMatchObject({
      status: "refunded",
    });
  });
});
