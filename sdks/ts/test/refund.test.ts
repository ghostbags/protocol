import { decodeFunctionData, encodeAbiParameters, encodeErrorResult, parseAbi } from "viem";
import type { Hex } from "viem";
import { describe, expect, it } from "vite-plus/test";
import { prepareRefund, submitRefund } from "../src/actions/index.ts";
import type { RefundPlan } from "../src/actions/index.ts";
import { xLayerTestnet } from "../src/chains/index.ts";
import type { GhostChain } from "../src/chains/index.ts";
import { createGhostClient, custom, isGhostBagsError } from "../src/index.ts";
import type { GhostBagsError } from "../src/index.ts";

const POOL = "0x00000000000000000000000000000000000000b0";
const DEPOSITOR = "0xC8973D0c369B35CD95bee364715dD123D454296E";
const TOKEN = "0x0dC64E812D9Dd4Dd83fB00Fc874d2EA973130848";

const callAbi = parseAbi(["function getShield(uint256)", "function refund(uint256)"]);

const SHIELD_TUPLE = [
  {
    type: "tuple",
    components: [
      { name: "depositor", type: "address" },
      { name: "queuedAt", type: "uint40" },
      { name: "status", type: "uint8" },
      { name: "protocolFeeBps", type: "uint16" },
      { name: "appFeeBps", type: "uint16" },
      { name: "token", type: "address" },
      { name: "amount", type: "uint64" },
      { name: "asset", type: "uint32" },
      { name: "appId", type: "uint256" },
    ],
  },
] as const;

const SHIELD = encodeAbiParameters(SHIELD_TUPLE, [
  {
    depositor: DEPOSITOR,
    queuedAt: 1_798_878_295,
    status: 3,
    protocolFeeBps: 10,
    appFeeBps: 10,
    token: TOKEN,
    amount: 100_000n,
    asset: 1,
    appId: 1n,
  },
]);

const NOT_AVAILABLE = encodeErrorResult({
  abi: parseAbi(["error RefundNotAvailable(uint256 shieldId, uint256 availableAt)"]),
  errorName: "RefundNotAvailable",
  args: [7n, 1_798_964_695n],
});

const NOT_DEPOSITOR = encodeErrorResult({
  abi: parseAbi(["error NotDepositor(uint256 shieldId, address caller)"]),
  errorName: "NotDepositor",
  args: [7n, "0x00000000000000000000000000000000000000c1"],
});

const UNKNOWN_SHIELD = encodeErrorResult({
  abi: parseAbi(["error UnknownShield(uint256 shieldId)"]),
  errorName: "UnknownShield",
  args: [7n],
});

type CallAnswer = { readonly result: Hex } | { readonly revert: Hex };

type Answers = {
  readonly accounts?: ReadonlyArray<string>;
  readonly getShield?: CallAnswer;
  readonly refund?: CallAnswer;
};

type RpcRequest = { readonly method: string; readonly params?: ReadonlyArray<unknown> };

const callData = (params: ReadonlyArray<unknown> | undefined): Hex => {
  const [call] = params ?? [];
  return typeof call === "object" &&
    call !== null &&
    "data" in call &&
    typeof call.data === "string"
    ? `0x${call.data.slice(2)}`
    : expect.fail("eth_call has no data");
};

const answerCall = (answer: CallAnswer | undefined): Promise<Hex> =>
  answer === undefined
    ? Promise.reject(new Error("unexpected eth_call"))
    : "result" in answer
      ? Promise.resolve(answer.result)
      : Promise.reject(
          Object.assign(new Error("execution reverted"), { code: 3, data: answer.revert }),
        );

const chainWithPool: GhostChain = {
  ...xLayerTestnet,
  contracts: { multicall3: xLayerTestnet.contracts.multicall3, ghostPool: { address: POOL } },
};

const clientAnswering = (answers: Answers) => {
  const calls: Array<string> = [];
  const request = ({ method, params }: RpcRequest): Promise<Hex | ReadonlyArray<string>> => {
    calls.push(method);
    if (method === "eth_accounts") {
      return Promise.resolve(answers.accounts ?? []);
    }
    if (method !== "eth_call") {
      return Promise.reject(new Error(`unexpected ${method}`));
    }
    const { functionName } = decodeFunctionData({ abi: callAbi, data: callData(params) });
    return answerCall(functionName === "getShield" ? answers.getShield : answers.refund);
  };
  return {
    calls,
    client: createGhostClient({ chain: chainWithPool, transport: custom({ request }) }),
  };
};

const rejectionOf = async <Value>(run: () => Promise<Value>): Promise<GhostBagsError> =>
  run().then(
    () => expect.fail("the action should reject"),
    (error: unknown) =>
      isGhostBagsError(error) ? error : expect.fail(`not a Ghost Bags error: ${String(error)}`),
  );

describe("prepareRefund", () => {
  it("plans the Refund of the whole Shield amount to its depositor", async () => {
    const { client } = clientAnswering({
      getShield: { result: SHIELD },
      refund: { result: "0x" },
    });

    const plan = await prepareRefund(client, { shieldId: 7n, account: DEPOSITOR });

    expect(plan).toStrictEqual({
      pool: POOL,
      shieldId: 7n,
      account: DEPOSITOR,
      token: TOKEN,
      amount: 100_000n,
    });
  });

  it("takes the account of the wallet when the parameters have none", async () => {
    const { client } = clientAnswering({
      accounts: [DEPOSITOR],
      getShield: { result: SHIELD },
      refund: { result: "0x" },
    });

    const plan = await prepareRefund(client, { shieldId: 7n });

    expect(plan.account).toBe(DEPOSITOR);
  });

  it("rejects with RefundNotAvailableError and the time the Refund opens", async () => {
    const { client } = clientAnswering({
      getShield: { result: SHIELD },
      refund: { revert: NOT_AVAILABLE },
    });

    const error = await rejectionOf(() =>
      prepareRefund(client, { shieldId: 7n, account: DEPOSITOR }),
    );

    expect(error).toMatchObject({
      _tag: "RefundNotAvailableError",
      shieldId: 7n,
      availableAt: 1_798_964_695n,
    });
  });

  it("rejects with RefundRejectedError when the Pool refuses the Refund for another reason", async () => {
    const { client } = clientAnswering({
      getShield: { result: SHIELD },
      refund: { revert: NOT_DEPOSITOR },
    });

    const error = await rejectionOf(() =>
      prepareRefund(client, { shieldId: 7n, account: DEPOSITOR }),
    );

    expect(error).toMatchObject({
      _tag: "RefundRejectedError",
      shieldId: 7n,
      reason: "NotDepositor",
    });
  });

  it("rejects with ShieldNotFoundError for a shield that the Pool does not have", async () => {
    const { client } = clientAnswering({ getShield: { revert: UNKNOWN_SHIELD } });

    const error = await rejectionOf(() =>
      prepareRefund(client, { shieldId: 7n, account: DEPOSITOR }),
    );

    expect(error).toMatchObject({ _tag: "ShieldNotFoundError", shieldId: 7n });
  });

  it("rejects with ShieldNotFoundError for a shield id below 1, with no chain read", async () => {
    const { calls, client } = clientAnswering({});

    const error = await rejectionOf(() =>
      prepareRefund(client, { shieldId: 0n, account: DEPOSITOR }),
    );

    expect(error).toMatchObject({ _tag: "ShieldNotFoundError", shieldId: 0n });
    expect(calls).toStrictEqual([]);
  });
});

describe("submitRefund", () => {
  const plan: RefundPlan = {
    pool: POOL,
    shieldId: 7n,
    account: DEPOSITOR,
    token: TOKEN,
    amount: 100_000n,
  };

  it("rejects with RefundNotAvailableError before it sends a transaction", async () => {
    const { calls, client } = clientAnswering({ refund: { revert: NOT_AVAILABLE } });

    const error = await rejectionOf(() => submitRefund(client, plan));

    expect(error).toMatchObject({ _tag: "RefundNotAvailableError", shieldId: 7n });
    expect(calls).not.toContain("eth_sendTransaction");
  });
});
