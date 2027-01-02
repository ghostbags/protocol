import { screeningDigest } from "@ghostbags/crypto";
import type { Address, Hex } from "viem";
import {
  bytesToHex,
  createPublicClient,
  createTestClient,
  createWalletClient,
  decodeAbiParameters,
  hexToBytes,
  http,
  keccak256,
  parseAbi,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { foundry } from "viem/chains";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import { encodeVerifyInput, verifyInput } from "xlayer-pqc/ml-dsa";
import type { RunningScreener, ScreeningOutcome, SendScreeningBatch } from "../../src/index.ts";
import {
  batchSender,
  batchSigner,
  createScreener,
  screeningPoolReader,
  screenerKeyFromSeed,
  startScreener,
} from "../../src/index.ts";
import type { Anvil } from "./anvil.ts";
import { anvilPort, startAnvil } from "./anvil.ts";
import { ML_DSA_65_PRECOMPILE, stubAcceptSlot } from "./contracts.ts";
import type { ScreeningChain } from "./screening-pool.ts";
import {
  deployScreeningPool,
  MIN_SHIELD,
  shieldFrom,
  TEST_POOL_ABI,
  TEST_TOKEN_ABI,
} from "./screening-pool.ts";

const ACCEPTED: Hex = `0x${"00".repeat(31)}01`;
const SENDER_KEY = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
const SEED = new Uint8Array(32).fill(0x21);
const KEY = screenerKeyFromSeed(SEED);
const SDN_LIST = (listed: Address): string =>
  `<sdnList><id><idType>Digital Currency Address - ETH</idType><idNumber>${listed}</idNumber></id></sdnList>`;

const STATUS_ABI = parseAbi([
  "function getShield(uint256 shieldId) view returns ((address depositor, uint40 queuedAt, uint8 status, uint16 protocolFeeBps, uint16 appFeeBps, address token, uint64 amount, uint32 asset, uint256 appId))",
]);

type Accounts = {
  readonly owner: Address;
  readonly clean: readonly [Address, Address];
  readonly listed: Address;
};

type Setup = {
  readonly rpcUrl: string;
  readonly chain: ScreeningChain;
  readonly accounts: Accounts;
};

const state: {
  anvil?: Anvil | undefined;
  setup?: Setup | undefined;
  running?: RunningScreener | undefined;
} = {};

const ready = (): Setup => state.setup ?? expect.fail("The local chain did not start.");

const clientsOf = (rpcUrl: string) => ({
  public: createPublicClient({ chain: foundry, transport: http(rpcUrl) }),
  test: createTestClient({ chain: foundry, mode: "anvil", transport: http(rpcUrl) }),
  wallet: createWalletClient({ chain: foundry, transport: http(rpcUrl) }),
});

const accountsOf = async (rpcUrl: string): Promise<Accounts> => {
  const [owner, first, second, listed] = await clientsOf(rpcUrl).wallet.getAddresses();
  return owner === undefined || first === undefined || second === undefined || listed === undefined
    ? expect.fail("anvil has fewer than 4 accounts")
    : { owner, clean: [first, second], listed };
};

const throughStub =
  (rpcUrl: string, chainPool: Address) =>
  (send: SendScreeningBatch): SendScreeningBatch =>
  async (plan, signature) => {
    const [publicKey, mlDsaSignature] = decodeAbiParameters(
      [{ type: "bytes" }, { type: "bytes" }],
      signature,
    );
    const digest = screeningDigest({
      chainId: BigInt(foundry.id),
      pool: chainPool,
      decision: plan.decision,
      shieldIds: plan.shieldIds,
    });
    const input = encodeVerifyInput(
      hexToBytes(publicKey),
      hexToBytes(mlDsaSignature),
      hexToBytes(digest.isOk() ? digest.value : expect.fail("no digest")),
    );
    expect(verifyInput(input)).toBe(true);
    await clientsOf(rpcUrl).test.setStorageAt({
      address: ML_DSA_65_PRECOMPILE,
      index: stubAcceptSlot(input),
      value: ACCEPTED,
    });
    return send(plan, signature);
  };

const acceptOnStub = (rpcUrl: string, chainPool: Address): SendScreeningBatch =>
  throughStub(
    rpcUrl,
    chainPool,
  )(batchSender({ rpcUrl, account: privateKeyToAccount(SENDER_KEY), pool: chainPool }));

const statusOf = async (rpcUrl: string, pool: Address, shieldId: bigint): Promise<number> =>
  (
    await clientsOf(rpcUrl).public.readContract({
      address: pool,
      abi: STATUS_ABI,
      functionName: "getShield",
      args: [shieldId],
    })
  ).status;

const balanceOf = (rpcUrl: string, token: Address, account: Address): Promise<bigint> =>
  clientsOf(rpcUrl).public.readContract({
    address: token,
    abi: TEST_TOKEN_ABI,
    functionName: "balanceOf",
    args: [account],
  });

beforeEach(async () => {
  const port = anvilPort();
  if (port === undefined) {
    return expect.fail("Set ANVIL_PORT to a free port for the local chain.");
  }
  const anvil = await startAnvil(port);
  if (anvil.isErr()) {
    return expect.fail(anvil.error);
  }
  state.anvil = anvil.value;
  const rpcUrl = anvil.value.rpcUrl;
  const accounts = await accountsOf(rpcUrl);
  const chain = await deployScreeningPool(rpcUrl, accounts.owner, keccak256(KEY.publicKey));
  if (chain.isErr()) {
    return expect.fail(chain.error);
  }
  await shieldFrom(rpcUrl, chain.value, accounts.owner, accounts.clean[0]);
  await shieldFrom(rpcUrl, chain.value, accounts.owner, accounts.listed);
  await shieldFrom(rpcUrl, chain.value, accounts.owner, accounts.clean[1]);
  state.setup = { rpcUrl, chain: chain.value, accounts };
  return undefined;
});

afterEach(async () => {
  await state.running?.close();
  state.running = undefined;
  await state.anvil?.stop();
  state.anvil = undefined;
});

afterAll(async () => {
  await state.anvil?.stop();
});

describe("the screener on a local chain", () => {
  it("approves the clean shields in one batch and rejects the listed one, and the listed depositor gets a refund at once", async () => {
    const { rpcUrl, chain, accounts } = ready();
    const outcomes: Array<ScreeningOutcome> = [];
    const screener = createScreener({
      pool: screeningPoolReader(rpcUrl, chain.pool),
      send: acceptOnStub(rpcUrl, chain.pool),
      sign: batchSigner({ key: KEY, chainId: BigInt(foundry.id), pool: chain.pool }),
      list: () => ({ addresses: [accounts.listed.toLowerCase()] }),
      maxBatch: 50,
      onOutcome: (outcome) => {
        outcomes.push(outcome);
      },
    });

    const report = await screener.round();

    expect(report).toStrictEqual({ status: "done", shieldCount: 3n, batches: 2 });
    expect(
      outcomes.map(({ status, decision, shieldIds }) => ({ status, decision, shieldIds })),
    ).toEqual([
      { status: "sent", decision: "reject", shieldIds: [2n] },
      { status: "sent", decision: "approve", shieldIds: [1n, 3n] },
    ]);
    expect(await Promise.all([1n, 2n, 3n].map((id) => statusOf(rpcUrl, chain.pool, id)))).toEqual([
      2, 3, 2,
    ]);
    const wallet = clientsOf(rpcUrl).wallet;
    const refund = await wallet.writeContract({
      account: accounts.listed,
      chain: foundry,
      address: chain.pool,
      abi: TEST_POOL_ABI,
      functionName: "refund",
      args: [2n],
    });
    await clientsOf(rpcUrl).public.waitForTransactionReceipt({ hash: refund });
    expect(await balanceOf(rpcUrl, chain.token, accounts.listed)).toBe(MIN_SHIELD);
    expect(await statusOf(rpcUrl, chain.pool, 2n)).toBe(4);
    expect((await screener.round()).status).toBe("done");
    expect(outcomes).toHaveLength(2);
  });

  it("starts from the environment, serves the status route and reports why the pool refuses a batch", async () => {
    const { rpcUrl, chain, accounts } = ready();
    const outcomes: Array<ScreeningOutcome> = [];
    const started = await startScreener(
      {
        SCREENER_MLDSA_KEY: bytesToHex(SEED),
        SCREENER_SENDER_KEY: SENDER_KEY,
        SCREENER_POOL_ADDRESS: chain.pool,
        SCREENER_SANCTIONS_URL: "http://lists.invalid/sdn.xml",
        SCREENER_POLL_MS: "50",
        RPC_URL: rpcUrl,
        PORT: "0",
      },
      {
        fetchText: () => Promise.resolve(new Response(SDN_LIST(accounts.listed))),
        onOutcome: (outcome) => {
          outcomes.push(outcome);
        },
      },
    );
    if (started.isErr()) {
      return expect.fail(started.error.message);
    }
    state.running = started.value;
    await expect.poll(() => outcomes.length, { timeout: 10_000 }).toBeGreaterThanOrEqual(2);
    expect(outcomes.slice(0, 2)).toMatchObject([
      { status: "failed", decision: "reject", shieldIds: [2n] },
      { status: "failed", decision: "approve", shieldIds: [1n, 3n] },
    ]);
    expect(outcomes[0]?.status === "failed" && outcomes[0].reason).toContain(
      "InvalidScreenerSignature",
    );
    const base = `http://127.0.0.1:${started.value.port}`;
    const status = await fetch(`${base}/screen/status/2`);
    expect(await status.json()).toStrictEqual({
      shieldId: "2",
      status: "waiting",
      transactionHash: null,
    });
    const health = await fetch(`${base}/health`);
    expect(await health.json()).toMatchObject({
      service: "screener",
      status: "ok",
      sanctionsList: { addresses: 1 },
      shieldCount: "3",
    });
    return undefined;
  });

  it("starts from the environment with a wrapper around its sender, so that its batches land through the wrapper", async () => {
    const { rpcUrl, chain, accounts } = ready();
    const outcomes: Array<ScreeningOutcome> = [];
    const started = await startScreener(
      {
        SCREENER_MLDSA_KEY: bytesToHex(SEED),
        SCREENER_SENDER_KEY: SENDER_KEY,
        SCREENER_POOL_ADDRESS: chain.pool,
        SCREENER_SANCTIONS_URL: "http://lists.invalid/sdn.xml",
        SCREENER_POLL_MS: "50",
        RPC_URL: rpcUrl,
        PORT: "0",
      },
      {
        fetchText: () => Promise.resolve(new Response(SDN_LIST(accounts.listed))),
        wrapSend: throughStub(rpcUrl, chain.pool),
        onOutcome: (outcome) => {
          outcomes.push(outcome);
        },
      },
    );
    if (started.isErr()) {
      return expect.fail(started.error.message);
    }
    state.running = started.value;
    await expect.poll(() => outcomes.length, { timeout: 10_000 }).toBeGreaterThanOrEqual(2);
    expect(
      outcomes
        .slice(0, 2)
        .map(({ status, decision, shieldIds }) => ({ status, decision, shieldIds })),
    ).toEqual([
      { status: "sent", decision: "reject", shieldIds: [2n] },
      { status: "sent", decision: "approve", shieldIds: [1n, 3n] },
    ]);
    expect(await Promise.all([1n, 2n, 3n].map((id) => statusOf(rpcUrl, chain.pool, id)))).toEqual([
      2, 3, 2,
    ]);
    return undefined;
  });

  it("does not start with a screener key that the pool does not know", async () => {
    const { rpcUrl, chain } = ready();
    const started = await startScreener(
      {
        SCREENER_MLDSA_KEY: `0x${"22".repeat(32)}`,
        SCREENER_SENDER_KEY: SENDER_KEY,
        SCREENER_POOL_ADDRESS: chain.pool,
        RPC_URL: rpcUrl,
        PORT: "0",
      },
      { fetchText: () => expect.fail("the screener must not load the list with a wrong key") },
    );
    expect(started.isErr() && started.error._tag).toBe("ScreenerKeyMismatchError");
  });
});
