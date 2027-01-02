import { readFileSync } from "node:fs";
import { parseAppRegistrationVectors } from "@ghostbags/crypto";
import type { AppRegistrationVector } from "@ghostbags/crypto";
import { describe, expect, it } from "vite-plus/test";
import { prepareRegisterApp, submitRegisterApp } from "../src/actions/index.ts";
import type { PrepareRegisterAppParameters } from "../src/actions/index.ts";
import { xLayerTestnet } from "../src/chains/index.ts";
import type { GhostChain } from "../src/chains/index.ts";
import { createGhostClient, custom, deriveAppKey, isGhostBagsError } from "../src/index.ts";
import type { GhostBagsError } from "../src/index.ts";

const vectors = parseAppRegistrationVectors(
  readFileSync(new URL("../../../vectors/app-registrations.json", import.meta.url), "utf8"),
).match({
  ok: (parsed) => parsed,
  err: (error) => expect.fail(error.message),
});

const vectorAt = (index: number): AppRegistrationVector =>
  vectors[index] ?? expect.fail(`no app registration vector ${index}`);

const fullFee = vectorAt(0);

const bytes = (hex: string): Uint8Array => Uint8Array.from(Buffer.from(hex.slice(2), "hex"));

const localChain = (ghostPass: `0x${string}` | undefined): GhostChain => ({
  ...xLayerTestnet,
  id: Number(fullFee.chainId),
  name: "Local",
  contracts:
    ghostPass === undefined
      ? { multicall3: xLayerTestnet.contracts.multicall3 }
      : { multicall3: xLayerTestnet.contracts.multicall3, ghostPass: { address: ghostPass } },
});

type RpcCall = { readonly method: string };

type Answers = Readonly<Record<string, () => Promise<string>>>;

const word = (value: number): string => `0x${value.toString(16).padStart(64, "0")}`;

const fakeWallet = (answers: Answers) => {
  const calls: Array<string> = [];
  const request = ({ method }: RpcCall): Promise<string> => {
    calls.push(method);
    const answer = answers[method];
    return answer === undefined ? Promise.reject(new Error(`unexpected ${method}`)) : answer();
  };
  return { calls, provider: { request } };
};

const clientWith = (answers: Answers, chain: GhostChain = localChain(fullFee.ghostPass)) => {
  const wallet = fakeWallet(answers);
  return {
    calls: wallet.calls,
    client: createGhostClient({ chain, transport: custom(wallet.provider) }),
  };
};

const parametersOf = (vector: AppRegistrationVector): PrepareRegisterAppParameters => ({
  appKey: deriveAppKey(bytes(vector.bagSeed), vector.appKeyIndex),
  account: vector.holder,
  name: vector.appName,
  feeRecipient: vector.feeRecipient,
  feeBps: vector.feeBps,
});

const rejectionOf = <Value>(run: () => Promise<Value>): Promise<GhostBagsError> =>
  run().then(
    () => expect.fail("the action should reject"),
    (error: unknown) =>
      isGhostBagsError(error) ? error : expect.fail(`not a Ghost Bags error: ${String(error)}`),
  );

const unregistered = { eth_call: async () => word(0) };

describe("prepareRegisterApp", () => {
  it.each([vectorAt(0), vectorAt(1)].map((vector) => [vector.name, vector] as const))(
    "signs the registration digest of the vectors: %s",
    async (_name, vector) => {
      const { client } = clientWith(unregistered);

      const plan = await prepareRegisterApp(client, parametersOf(vector));

      expect(plan).toStrictEqual({
        ghostPass: vector.ghostPass,
        account: vector.holder,
        name: vector.appName,
        feeRecipient: vector.feeRecipient,
        feeBps: vector.feeBps,
        publicKey: vector.publicKey,
        digest: vector.digest,
        signature: vector.signature,
      });
    },
  );

  it("rejects a fee of 31 basis points before it calls the chain", async () => {
    const { client, calls } = clientWith(unregistered);

    const error = await rejectionOf(() => prepareRegisterApp(client, parametersOf(vectorAt(2))));

    expect(error).toMatchObject({ _tag: "InvalidAppFeeError", feeBps: 31, maxFeeBps: 30 });
    expect(calls).toStrictEqual([]);
  });

  it("rejects a fee that is not a whole number of basis points", async () => {
    const { client } = clientWith(unregistered);

    const error = await rejectionOf(() =>
      prepareRegisterApp(client, { ...parametersOf(fullFee), feeBps: 1.5 }),
    );

    expect(error).toMatchObject({ _tag: "InvalidAppFeeError", feeBps: 1.5 });
  });

  it("rejects a bad fee recipient address", async () => {
    const { client } = clientWith(unregistered);

    const error = await rejectionOf(() =>
      prepareRegisterApp(client, { ...parametersOf(fullFee), feeRecipient: "0x1234" }),
    );

    expect(error).toMatchObject({ _tag: "InvalidAppRegistrationError", field: "feeRecipient" });
  });

  it("rejects an App key that already registered an App", async () => {
    const { client } = clientWith({ eth_call: async () => word(5) });

    const error = await rejectionOf(() => prepareRegisterApp(client, parametersOf(fullFee)));

    expect(error).toMatchObject({ _tag: "AppKeyAlreadyRegisteredError", appId: 5 });
  });

  it("rejects on a chain with no GhostPass", async () => {
    const { client } = clientWith(unregistered, localChain(undefined));

    const error = await rejectionOf(() => prepareRegisterApp(client, parametersOf(fullFee)));

    expect(error).toMatchObject({
      _tag: "ContractNotDeployedError",
      contract: "ghostPass",
      chainId: 31_337,
    });
  });

  it("rejects with an RpcRequestError when the chain read fails", async () => {
    const { client } = clientWith({
      eth_call: () => Promise.reject(new Error("down")),
    });

    const error = await rejectionOf(() => prepareRegisterApp(client, parametersOf(fullFee)));

    expect(error._tag).toBe("RpcRequestError");
  });
});

describe("submitRegisterApp", () => {
  it("rejects with a WalletRejectedError when the wallet rejects the transaction", async () => {
    const { client } = clientWith({
      ...unregistered,
      eth_chainId: async () => "0x7a69",
      eth_estimateGas: async () => "0x100000",
      eth_sendTransaction: () =>
        Promise.reject(Object.assign(new Error("User rejected the request."), { code: 4001 })),
    });
    const plan = await prepareRegisterApp(client, parametersOf(fullFee));

    const error = await rejectionOf(() => submitRegisterApp(client, plan));

    expect(error._tag).toBe("WalletRejectedError");
  });
});
