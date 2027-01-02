import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import {
  encodeAbiParameters,
  encodeErrorResult,
  encodeEventTopics,
  toFunctionSelector,
} from "viem";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import { prepareShield, submitShield } from "../src/actions/index.ts";
import type { ShieldPlan } from "../src/actions/index.ts";
import { xLayerTestnet } from "../src/chains/index.ts";
import { ghostPoolAbi } from "../src/contracts/ghost-pool-abi.ts";
import type { GhostChain } from "../src/chains/index.ts";
import { createGhostClient, custom, isGhostBagsError, loadCrypto, openBag } from "../src/index.ts";
import type { Bag, GhostBagsError } from "../src/index.ts";
import { emptyBagState } from "./empty-bag-state.ts";

const POOL = "0x00000000000000000000000000000000000000b0";
const TOKEN = "0x00000000000000000000000000000000000000a1";

type RpcCall = { readonly method: string };

type Answer = string | ReadonlyArray<string>;

type Answers = Readonly<Record<string, () => Promise<Answer>>>;

const chainWithPool = (pool: `0x${string}` | undefined): GhostChain => ({
  ...xLayerTestnet,
  contracts:
    pool === undefined
      ? { multicall3: xLayerTestnet.contracts.multicall3 }
      : { multicall3: xLayerTestnet.contracts.multicall3, ghostPool: { address: pool } },
});

const clientWith = (answers: Answers, chain: GhostChain = chainWithPool(POOL)) => {
  const calls: Array<string> = [];
  const request = ({ method }: RpcCall): Promise<Answer> => {
    calls.push(method);
    const answer = answers[method];
    return answer === undefined ? Promise.reject(new Error(`unexpected ${method}`)) : answer();
  };
  return { calls, client: createGhostClient({ chain, appId: 1, transport: custom({ request }) }) };
};

const rejectionOf = <Value>(run: () => Promise<Value>): Promise<GhostBagsError> =>
  run().then(
    () => expect.fail("the action should reject"),
    (error: unknown) =>
      isGhostBagsError(error) ? error : expect.fail(`not a Ghost Bags error: ${String(error)}`),
  );

beforeAll(async () => {
  const require = createRequire(import.meta.url);
  await loadCrypto({
    wasm: readFileSync(require.resolve("@orbinum/crypto/orbinum_crypto_bg.wasm")),
  });
});

const bag = () => openBag(new Uint8Array(32).fill(0x05));

const stateOf = (owner: Bag) => emptyBagState(1952, POOL, owner);

const planOf = (): ShieldPlan => ({
  pool: POOL,
  account: undefined,
  token: TOKEN,
  amount: 100_000n,
  asset: 1,
  appId: 1,
  protocolFeeBps: 10,
  appFeeBps: 30,
  maxAppFeeBps: 30,
  protocolFee: 100n,
  appFee: 300n,
  netAmount: 99_600n,
  hiddenOwner: `0x${"00".repeat(48)}`,
  memo: `0x11${"00".repeat(100)}`,
  state: stateOf(bag()),
});

describe("prepareShield", () => {
  it.each([0n, -1n])("refuses the amount %s before any RPC call", async (amount) => {
    const { calls, client } = clientWith({});

    const error = await rejectionOf(() =>
      prepareShield(client, { bag: bag(), state: stateOf(bag()), token: TOKEN, amount }),
    );

    expect(error).toMatchObject({ _tag: "InvalidShieldAmountError", amount });
    expect(calls).toStrictEqual([]);
  });

  it("refuses a chain with no GhostPool", async () => {
    const { client } = clientWith({}, chainWithPool(undefined));

    const error = await rejectionOf(() =>
      prepareShield(client, { bag: bag(), state: stateOf(bag()), token: TOKEN, amount: 100_000n }),
    );

    expect(error).toMatchObject({
      _tag: "ContractNotDeployedError",
      contract: "ghostPool",
      chainId: 1952,
    });
  });

  it("refuses the state of another Bag before it reads the Pool", async () => {
    const { calls, client } = clientWith({});
    const other = openBag(new Uint8Array(32).fill(0x06));

    const error = await rejectionOf(() =>
      prepareShield(client, { bag: bag(), state: stateOf(other), token: TOKEN, amount: 100_000n }),
    );

    expect(error).toMatchObject({ _tag: "BagStateMismatchError", field: "owner" });
    expect(calls).toStrictEqual([]);
  });

  it("turns an RPC failure into an RpcRequestError", async () => {
    const { client } = clientWith({ eth_call: () => Promise.reject(new Error("down")) });

    const error = await rejectionOf(() =>
      prepareShield(client, { bag: bag(), state: stateOf(bag()), token: TOKEN, amount: 100_000n }),
    );

    expect(error._tag).toBe("RpcRequestError");
  });
});

describe("submitShield", () => {
  it("refuses a wallet with no account before it sends anything", async () => {
    const { calls, client } = clientWith({ eth_accounts: async () => [] });

    const error = await rejectionOf(() => submitShield(client, planOf()));

    expect(error._tag).toBe("NoWalletAccountError");
    expect(calls).toStrictEqual(["eth_accounts"]);
  });

  it("turns a wallet rejection into a WalletRejectedError", async () => {
    const rejected = Object.assign(new Error("User rejected the request."), { code: 4001 });
    const { client } = clientWith({ eth_accounts: () => Promise.reject(rejected) });

    const error = await rejectionOf(() => submitShield(client, planOf()));

    expect(error._tag).toBe("WalletRejectedError");
  });
});

const ACCOUNT = "0x00000000000000000000000000000000000000c1";
const APPROVE_HASH = `0x${"a1".repeat(32)}`;
const SHIELD_HASH = `0x${"b1".repeat(32)}`;
const SHIELD_ID = 7n;
const ALLOWANCE_SELECTOR = toFunctionSelector("allowance(address,address)");
const APPROVE_SELECTOR = toFunctionSelector("approve(address,uint256)");

const receiptOf = (transactionHash: string, to: string, logs: ReadonlyArray<unknown>) => ({
  transactionHash,
  transactionIndex: "0x0",
  blockHash: `0x${"cd".repeat(32)}`,
  blockNumber: "0x10",
  from: ACCOUNT,
  to,
  cumulativeGasUsed: "0x1",
  gasUsed: "0x1",
  effectiveGasPrice: "0x1",
  contractAddress: null,
  logs,
  logsBloom: `0x${"00".repeat(256)}`,
  status: "0x1",
  type: "0x2",
});

const queuedLog = () => ({
  address: POOL,
  topics: encodeEventTopics({
    abi: ghostPoolAbi,
    eventName: "ShieldQueued",
    args: { shieldId: SHIELD_ID, depositor: ACCOUNT, token: TOKEN },
  }),
  data: encodeAbiParameters(
    [
      { type: "uint256" },
      { type: "uint256" },
      {
        type: "tuple",
        components: [
          { type: "uint32" },
          { type: "uint16" },
          { type: "uint16" },
          { type: "uint256" },
          { type: "uint256" },
          { type: "uint256" },
        ],
      },
      { type: "bytes" },
      { type: "bytes" },
    ],
    [planOf().amount, 1n, [1, 10, 30, 100n, 300n, 99_600n], planOf().hiddenOwner, planOf().memo],
  ),
  blockHash: `0x${"cd".repeat(32)}`,
  blockNumber: "0x10",
  transactionHash: SHIELD_HASH,
  transactionIndex: "0x0",
  logIndex: "0x0",
  removed: false,
});

const TOKEN_TRANSFER_FAILED = encodeErrorResult({
  abi: ghostPoolAbi,
  errorName: "TokenTransferFailed",
  args: [TOKEN],
});

type CallParams = ReadonlyArray<{ readonly data?: string; readonly to?: string }>;

const laggingChain = (staleUntilSleeps: number, allowance: bigint) => {
  const seen = { sent: 0 };
  const sleeps: Array<number> = [];
  const answerCall = (data: string): Promise<Answer> => {
    if (data.startsWith(ALLOWANCE_SELECTOR)) {
      return Promise.resolve(word(allowance));
    }
    if (data.startsWith(APPROVE_SELECTOR)) {
      return Promise.resolve(word(1n));
    }
    return sleeps.length < staleUntilSleeps
      ? Promise.reject(
          Object.assign(new Error("execution reverted"), { code: 3, data: TOKEN_TRANSFER_FAILED }),
        )
      : Promise.resolve(word(SHIELD_ID));
  };
  const request = ({ method, params }: RpcCall & { readonly params?: CallParams }) => {
    switch (method) {
      case "eth_accounts":
        return Promise.resolve([ACCOUNT]);
      case "eth_chainId":
        return Promise.resolve("0x7a0");
      case "eth_call":
        return answerCall(params?.[0]?.data ?? "");
      case "eth_estimateGas":
        return Promise.resolve("0x100000");
      case "eth_sendTransaction":
        seen.sent += 1;
        return Promise.resolve(seen.sent === 1 && allowance === 0n ? APPROVE_HASH : SHIELD_HASH);
      case "eth_getTransactionReceipt":
        return Promise.resolve(
          params?.[0] === APPROVE_HASH
            ? receiptOf(APPROVE_HASH, TOKEN, [])
            : receiptOf(SHIELD_HASH, POOL, [queuedLog()]),
        );
      case "eth_blockNumber":
        return Promise.resolve("0x10");
      default:
        return Promise.reject(new Error(`unexpected ${method}`));
    }
  };
  const client = createGhostClient({
    chain: chainWithPool(POOL),
    appId: 1,
    transport: custom({ request }),
    sleep: (ms) => {
      sleeps.push(ms);
      return Promise.resolve();
    },
  });
  return { client, seen, sleeps };
};

const word = (value: bigint): string => `0x${value.toString(16).padStart(64, "0")}`;

describe("submitShield after an approval", () => {
  it("simulates the Shield again while the RPC does not show the new approval yet", async () => {
    const { client, seen, sleeps } = laggingChain(2, 0n);

    const shielded = await submitShield(client, planOf());

    expect(shielded).toStrictEqual({
      shieldId: SHIELD_ID,
      transactionHash: SHIELD_HASH,
      blockNumber: 16n,
      approvalTransactionHash: APPROVE_HASH,
    });
    expect(sleeps).toStrictEqual([1000, 1000]);
    expect(seen.sent).toBe(2);
  });

  it("refuses at once when the token transfer fails with no new approval", async () => {
    const { client, sleeps } = laggingChain(1, planOf().amount);

    const error = await rejectionOf(() => submitShield(client, planOf()));

    expect(error).toMatchObject({ _tag: "ShieldRejectedError", reason: "TokenTransferFailed" });
    expect(sleeps).toStrictEqual([]);
  });

  it(
    "stops simulating after the approval wait, and names the refusal",
    { timeout: 60_000 },
    async () => {
      const { client, seen, sleeps } = laggingChain(100, 0n);

      const error = await rejectionOf(() => submitShield(client, planOf()));

      expect(error).toMatchObject({ _tag: "ShieldRejectedError", reason: "TokenTransferFailed" });
      expect(sleeps).toHaveLength(10);
      expect(seen.sent).toBe(1);
    },
  );
});
