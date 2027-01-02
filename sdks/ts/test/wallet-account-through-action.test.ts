import { describe, expect, it } from "vite-plus/test";
import { submitRefund } from "../src/actions/index.ts";
import { xLayerTestnet } from "../src/chains/index.ts";
import {
  createGhostClient,
  custom,
  http,
  isGhostBagsError,
  privateKeyWallet,
} from "../src/index.ts";

const ANVIL_KEY_0 = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
const OTHER = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
const POOL = "0x00000000000000000000000000000000000000b0";

const answers: Readonly<Record<string, string>> = {
  eth_chainId: "0x7a0",
  eth_call: "0x",
};

const rpc = http("https://rpc.example", {
  fetch: async (_input, init) => {
    const body: { readonly id?: number; readonly method?: string } = JSON.parse(String(init?.body));
    const result = answers[String(body.method)];
    return result === undefined
      ? Response.json({ jsonrpc: "2.0", id: body.id, error: { code: -32_601, message: "no" } })
      : Response.json({ jsonrpc: "2.0", id: body.id, result });
  },
});

describe("privateKeyWallet inside an action", () => {
  it("rejects a transaction from another account with NoWalletAccountError", async () => {
    const client = createGhostClient({
      chain: {
        ...xLayerTestnet,
        contracts: { ...xLayerTestnet.contracts, ghostPool: { address: POOL } },
      },
      transport: custom(privateKeyWallet(ANVIL_KEY_0, rpc)),
    });

    const error: unknown = await submitRefund(client, {
      pool: POOL,
      shieldId: 1n,
      account: OTHER,
      token: POOL,
      amount: 1n,
    }).then(
      () => expect.fail("the action should reject"),
      (error_: unknown) => error_,
    );

    expect(isGhostBagsError(error) && error._tag).toBe("NoWalletAccountError");
  });
});
