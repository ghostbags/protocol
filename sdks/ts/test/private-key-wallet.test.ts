import { parseTransaction } from "viem";
import type { Hex } from "viem";
import { describe, expect, it } from "vite-plus/test";
import { http, isGhostBagsError, privateKeyWallet } from "../src/index.ts";

const ANVIL_KEY_0 = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
const ANVIL_ADDRESS_0 = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";

type RpcCall = { readonly method: string; readonly params: unknown };

const recordingRpc = (record: (call: RpcCall) => void) =>
  http("https://rpc.example", {
    fetch: async (_input, init) => {
      const body: { readonly id?: number; readonly method?: string; readonly params?: unknown } =
        JSON.parse(String(init?.body));
      record({ method: String(body.method), params: body.params });
      return Response.json({ jsonrpc: "2.0", id: body.id, result: "0x7a0" });
    },
  });

const BLOCK = {
  number: "0x10",
  hash: `0x${"cd".repeat(32)}`,
  parentHash: `0x${"ab".repeat(32)}`,
  timestamp: "0x1",
  baseFeePerGas: "0x1",
  gasLimit: "0x1000000",
  gasUsed: "0x0",
  transactions: [],
};

const answerOf = (
  method: string,
  params: unknown,
  keep: (raw: Hex) => number,
): string | typeof BLOCK | null => {
  switch (method) {
    case "eth_chainId":
      return "0x7a0";
    case "eth_getTransactionCount":
      return "0x5";
    case "eth_estimateGas":
    case "eth_maxPriorityFeePerGas":
    case "eth_gasPrice":
      return "0x1";
    case "eth_getBlockByNumber":
      return BLOCK;
    case "eth_sendRawTransaction": {
      const [raw] = Array.isArray(params) ? params : [];
      const count = keep(
        typeof raw === "string" && raw.startsWith("0x") ? `0x${raw.slice(2)}` : "0x",
      );
      return `0x${String(count).padStart(64, "0")}`;
    }
    default:
      return null;
  }
};

const staleNonceRpc = (keep: (raw: Hex) => number) =>
  http("https://rpc.example", {
    fetch: async (_input, init) => {
      const body: { readonly id?: number; readonly method?: string; readonly params?: unknown } =
        JSON.parse(String(init?.body));
      return Response.json({
        jsonrpc: "2.0",
        id: body.id,
        result: answerOf(String(body.method), body.params, keep),
      });
    },
  });

describe("privateKeyWallet", () => {
  it("gives the next nonce to the next transaction while the RPC still shows the old count", async () => {
    const sent: Array<Hex> = [];
    const wallet = privateKeyWallet(
      ANVIL_KEY_0,
      staleNonceRpc((raw) => sent.push(raw)),
    );
    const transaction = { from: ANVIL_ADDRESS_0, to: ANVIL_ADDRESS_0, value: "0x1" };

    await wallet.request({ method: "eth_sendTransaction", params: [transaction] });
    await wallet.request({ method: "eth_sendTransaction", params: [transaction] });

    expect(sent.map((raw) => parseTransaction(raw).nonce)).toStrictEqual([5, 6]);
  });

  it("gives the address of the key as the only wallet account", async () => {
    const wallet = privateKeyWallet(ANVIL_KEY_0, http("https://rpc.example"));

    await expect(wallet.request({ method: "eth_accounts" })).resolves.toStrictEqual([
      ANVIL_ADDRESS_0,
    ]);
    await expect(wallet.request({ method: "eth_requestAccounts" })).resolves.toStrictEqual([
      ANVIL_ADDRESS_0,
    ]);
  });

  it("sends the other requests to the RPC", async () => {
    const calls: Array<RpcCall> = [];
    const wallet = privateKeyWallet(
      ANVIL_KEY_0,
      recordingRpc((call) => calls.push(call)),
    );

    await expect(wallet.request({ method: "eth_chainId" })).resolves.toBe("0x7a0");
    await expect(
      wallet.request({ method: "eth_getBalance", params: [ANVIL_ADDRESS_0, "latest"] }),
    ).resolves.toBe("0x7a0");
    expect(calls).toStrictEqual([
      { method: "eth_chainId", params: undefined },
      { method: "eth_getBalance", params: [ANVIL_ADDRESS_0, "latest"] },
    ]);
  });

  it("refuses a key that is not 32 bytes of hex", () => {
    for (const key of ["0x1234", ANVIL_KEY_0.slice(2), `${ANVIL_KEY_0.slice(0, -1)}g`]) {
      expect(() => privateKeyWallet(key, http("https://rpc.example"))).toThrow(
        expect.objectContaining({ _tag: "InvalidPrivateKeyError" }),
      );
    }
  });

  it("refuses a key outside the secp256k1 range and never shows the key", () => {
    for (const key of [`0x${"0".repeat(64)}`, `0x${"f".repeat(64)}`]) {
      expect(() => privateKeyWallet(key, http("https://rpc.example"))).toThrow(
        expect.objectContaining({
          _tag: "InvalidPrivateKeyError",
          message: expect.not.stringContaining(key.slice(2, 12)),
        }),
      );
    }
    expect(() =>
      privateKeyWallet(`${ANVIL_KEY_0.slice(0, -1)}g`, http("https://rpc.example")),
    ).toThrow(expect.objectContaining({ message: expect.not.stringContaining("ac0974bec3") }));
  });

  it("refuses a transaction from another account", async () => {
    const calls: Array<RpcCall> = [];
    const wallet = privateKeyWallet(
      ANVIL_KEY_0,
      recordingRpc((call) => calls.push(call)),
    );
    const other = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";

    const error: unknown = await wallet
      .request({ method: "eth_sendTransaction", params: [{ from: other, to: other }] })
      .then(
        () => expect.fail("the request should fail"),
        (error_: unknown) => error_,
      );

    expect(isGhostBagsError(error) && error._tag).toBe("NoWalletAccountError");
    expect(calls).toStrictEqual([]);
  });

  it("refuses an eth_sendTransaction with no transaction object", async () => {
    const wallet = privateKeyWallet(ANVIL_KEY_0, http("https://rpc.example"));

    const error: unknown = await wallet
      .request({ method: "eth_sendTransaction", params: "not a list" })
      .then(
        () => expect.fail("the request should fail"),
        (error_: unknown) => error_,
      );

    expect(error).toMatchObject({
      _tag: "InvalidWalletRequestError",
      method: "eth_sendTransaction",
    });
  });
});
