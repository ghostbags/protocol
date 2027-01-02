import { Result, TaggedError } from "better-result";
import { createPublicClient } from "viem";
import { describe, expect, it } from "vite-plus/test";
import { xLayerTestnet } from "../src/chains/index.ts";
import { toChainError } from "../src/errors/to-chain-error.ts";
import type { ChainError } from "../src/errors/to-chain-error.ts";
import {
  custom,
  http,
  isGhostBagsError,
  RpcRequestError,
  WalletRejectedError,
} from "../src/index.ts";
import type { ChainTransport } from "../src/index.ts";
import { throwOnError } from "../src/shell/throw-on-error.ts";
import { toViemTransport } from "../src/transports/to-viem-transport.ts";

class ForeignWalletRejectedError extends TaggedError("WalletRejectedError")<{
  message: string;
}> {}

const chainErrorOf = async (transport: ChainTransport): Promise<ChainError> =>
  createPublicClient({ chain: xLayerTestnet, transport: toViemTransport(transport) })
    .getChainId()
    .then(() => expect.fail("the request should fail"), toChainError);

const rejectingWallet = {
  request: () =>
    Promise.reject(Object.assign(new Error("User rejected the request."), { code: 4001 })),
};

const double = async (value: number) =>
  value < 0
    ? Result.err(new RpcRequestError({ message: "negative", cause: value }))
    : Result.ok(value * 2);

describe("isGhostBagsError", () => {
  it("accepts every Ghost Bags error", () => {
    expect(isGhostBagsError(new WalletRejectedError({ message: "no", cause: undefined }))).toBe(
      true,
    );
    expect(isGhostBagsError(new RpcRequestError({ message: "down", cause: undefined }))).toBe(true);
  });

  it("refuses other errors and values", () => {
    expect(isGhostBagsError(new Error("other"))).toBe(false);
    expect(isGhostBagsError(new ForeignWalletRejectedError({ message: "other" }))).toBe(false);
    expect(isGhostBagsError({ _tag: "WalletRejectedError" })).toBe(false);
    expect(isGhostBagsError(undefined)).toBe(false);
  });
});

describe("toChainError", () => {
  it("turns a wallet rejection into a WalletRejectedError", async () => {
    const error = await chainErrorOf(custom(rejectingWallet));

    expect(error).toBeInstanceOf(WalletRejectedError);
    expect(error.message).toBe("The wallet rejected the request.");
  });

  it("turns any other RPC failure into an RpcRequestError", async () => {
    const unavailable = http("https://down.example", {
      fetch: async () => new Response("down", { status: 503 }),
    });
    const error = await chainErrorOf(unavailable);

    expect(error).toBeInstanceOf(RpcRequestError);
    expect(error.message).toBe("The chain RPC request failed.");
  });
});

describe("throwOnError", () => {
  it("resolves with the ok value", async () => {
    await expect(throwOnError(double)(2)).resolves.toBe(4);
  });

  it("rejects with the error, which isGhostBagsError narrows", async () => {
    const rejection: unknown = await throwOnError(double)(-1).then(
      () => expect.fail("the action should reject"),
      (error: unknown) => error,
    );

    expect(isGhostBagsError(rejection)).toBe(true);
    expect(rejection).toMatchObject({ _tag: "RpcRequestError", cause: -1 });
  });
});
