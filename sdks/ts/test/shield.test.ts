import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import { prepareShield, submitShield } from "../src/actions/index.ts";
import type { ShieldPlan } from "../src/actions/index.ts";
import { xLayerTestnet } from "../src/chains/index.ts";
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
