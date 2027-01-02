import { createPublicClient } from "viem";
import { describe, expect, it } from "vite-plus/test";
import { xLayerTestnet } from "../src/chains/index.ts";
import { custom, fallback, http } from "../src/index.ts";
import type { ChainTransport, Fetch } from "../src/index.ts";
import { toViemTransport } from "../src/transports/to-viem-transport.ts";

const TESTNET_CHAIN_ID_HEX = "0x7a0";

const chainIdOf = (transport: ChainTransport): Promise<number> =>
  createPublicClient({ chain: xLayerTestnet, transport: toViemTransport(transport) }).getChainId();

const answerChainId: Fetch = async (_input, init) => {
  const request: unknown = JSON.parse(String(init?.body));
  const id = typeof request === "object" && request !== null && "id" in request ? request.id : 0;
  return new Response(JSON.stringify({ jsonrpc: "2.0", id, result: TESTNET_CHAIN_ID_HEX }), {
    headers: { "content-type": "application/json" },
  });
};

const answerUnavailable: Fetch = async () => new Response("down", { status: 503 });

const requestLog = () => {
  const urls: Array<string> = [];
  const through =
    (answer: Fetch): Fetch =>
    async (input, init) => {
      urls.push(String(input));
      return answer(input, init);
    };
  return { urls: (): ReadonlyArray<string> => urls, through };
};

describe("chain transports", () => {
  it("sends requests to an EIP-1193 wallet with custom", async () => {
    const methods: Array<string> = [];
    const wallet = {
      request: async ({ method }: { readonly method: string }) => {
        methods.push(method);
        return TESTNET_CHAIN_ID_HEX;
      },
    };

    await expect(chainIdOf(custom(wallet))).resolves.toBe(1952);
    expect(methods).toStrictEqual(["eth_chainId"]);
  });

  it("sends JSON-RPC requests to a URL with http", async () => {
    const log = requestLog();

    await expect(
      chainIdOf(http("https://rpc.example", { fetch: log.through(answerChainId) })),
    ).resolves.toBe(1952);
    expect(log.urls()).toStrictEqual(["https://rpc.example/"]);
  });

  it("moves to the next URL when one fails with fallback", async () => {
    const log = requestLog();
    const transport = fallback([
      http("https://down.example", { fetch: log.through(answerUnavailable) }),
      http("https://up.example", { fetch: log.through(answerChainId) }),
    ]);

    await expect(chainIdOf(transport)).resolves.toBe(1952);
    expect(log.urls()).toStrictEqual(["https://down.example/", "https://up.example/"]);
  });
});
