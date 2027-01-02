import { encodeAbiParameters, encodeErrorResult, parseAbi } from "viem";
import { describe, expect, it } from "vite-plus/test";
import { getShieldStatus } from "../src/actions/index.ts";
import { xLayerTestnet } from "../src/chains/index.ts";
import type { GhostChain } from "../src/chains/index.ts";
import { createGhostClient, custom, isGhostBagsError } from "../src/index.ts";
import type { GhostBagsError } from "../src/index.ts";

const POOL = "0x00000000000000000000000000000000000000b0";
const DEPOSITOR = "0xC8973D0c369B35CD95bee364715dD123D454296E";
const TOKEN = "0x0dC64E812D9Dd4Dd83fB00Fc874d2EA973130848";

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

const shieldWord = (status: number) =>
  encodeAbiParameters(SHIELD_TUPLE, [
    {
      depositor: DEPOSITOR,
      queuedAt: 1_798_878_295,
      status,
      protocolFeeBps: 10,
      appFeeBps: 10,
      token: TOKEN,
      amount: 100_000n,
      asset: 1,
      appId: 1n,
    },
  ]);

const UNKNOWN_SHIELD = encodeErrorResult({
  abi: parseAbi(["error UnknownShield(uint256 shieldId)"]),
  errorName: "UnknownShield",
  args: [9n],
});

type Answer = { readonly result: string } | { readonly revert: string } | "down";

const clientAnswering = (answer: Answer, chain: GhostChain = chainWithPool()) => {
  const calls: Array<string> = [];
  const request = ({ method }: { readonly method: string }) => {
    calls.push(method);
    if (method !== "eth_call" || answer === "down") {
      return Promise.reject(new Error(`the RPC is down for ${method}`));
    }
    return "result" in answer
      ? Promise.resolve(answer.result)
      : Promise.reject(
          Object.assign(new Error("execution reverted"), { code: 3, data: answer.revert }),
        );
  };
  return { calls, client: createGhostClient({ chain, transport: custom({ request }) }) };
};

function chainWithPool(): GhostChain {
  return {
    ...xLayerTestnet,
    contracts: { multicall3: xLayerTestnet.contracts.multicall3, ghostPool: { address: POOL } },
  };
}

const rejectionOf = async <Value>(run: () => Promise<Value>): Promise<GhostBagsError> =>
  run().then(
    () => expect.fail("the action should reject"),
    (error: unknown) =>
      isGhostBagsError(error) ? error : expect.fail(`not a Ghost Bags error: ${String(error)}`),
  );

describe("getShieldStatus", () => {
  it.each([
    [1, "waiting"],
    [2, "approved"],
    [3, "rejected"],
    [4, "refunded"],
    [5, "committed"],
  ])("shows a shield with the pool status %i as %s", async (code, status) => {
    const { client } = clientAnswering({ result: shieldWord(code) });
    expect(await getShieldStatus(client, { shieldId: 7n })).toStrictEqual({
      shieldId: 7n,
      status,
    });
  });

  it("rejects with ShieldNotFoundError for a shield that the pool does not have", async () => {
    const { client } = clientAnswering({ revert: UNKNOWN_SHIELD });
    const error = await rejectionOf(() => getShieldStatus(client, { shieldId: 9n }));
    expect(error).toMatchObject({ _tag: "ShieldNotFoundError", shieldId: 9n });
  });

  it("rejects with ShieldNotFoundError for a shield id below 1, with no chain read", async () => {
    const { client, calls } = clientAnswering("down");
    const error = await rejectionOf(() => getShieldStatus(client, { shieldId: 0n }));
    expect(error).toMatchObject({ _tag: "ShieldNotFoundError", shieldId: 0n });
    expect(calls).toEqual([]);
  });

  it("rejects with UnknownShieldStatusError for a status that this SDK does not know", async () => {
    const { client } = clientAnswering({ result: shieldWord(9) });
    const error = await rejectionOf(() => getShieldStatus(client, { shieldId: 1n }));
    expect(error).toMatchObject({ _tag: "UnknownShieldStatusError", shieldId: 1n, code: 9 });
  });

  it("rejects with RpcRequestError when the chain does not answer", async () => {
    const { client } = clientAnswering("down");
    const error = await rejectionOf(() => getShieldStatus(client, { shieldId: 1n }));
    expect(error._tag).toBe("RpcRequestError");
  });

  it("rejects with ContractNotDeployedError on a chain with no pool", async () => {
    const { client } = clientAnswering(
      { result: shieldWord(1) },
      { ...xLayerTestnet, contracts: { multicall3: xLayerTestnet.contracts.multicall3 } },
    );
    const error = await rejectionOf(() => getShieldStatus(client, { shieldId: 1n }));
    expect(error).toMatchObject({ _tag: "ContractNotDeployedError", contract: "ghostPool" });
  });
});
