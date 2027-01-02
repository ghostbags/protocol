import { readFileSync } from "node:fs";
import { parseAppChangeVectors, parseAppRegistrationVectors } from "@ghostbags/crypto";
import type { AppChangeVector } from "@ghostbags/crypto";
import { decodeFunctionData, encodeErrorResult, encodeFunctionResult, getAddress } from "viem";
import type { Hex } from "viem";
import { describe, expect, it } from "vite-plus/test";
import { getApp, prepareAppChange, submitAppChange } from "../src/actions/index.ts";
import type { AppChangePlan, PrepareAppChangeParameters } from "../src/actions/index.ts";
import { xLayerTestnet } from "../src/chains/index.ts";
import type { GhostChain } from "../src/chains/index.ts";
import { ghostPassAbi } from "../src/contracts/ghost-pass-abi.ts";
import { createGhostClient, custom, deriveAppKey, isGhostBagsError } from "../src/index.ts";
import type { GhostBagsError } from "../src/index.ts";

const changes = parseAppChangeVectors(
  readFileSync(new URL("../../../vectors/app-changes.json", import.meta.url), "utf8"),
).match({
  ok: (parsed) => parsed,
  err: (error) => expect.fail(error.message),
});

const registration = parseAppRegistrationVectors(
  readFileSync(new URL("../../../vectors/app-registrations.json", import.meta.url), "utf8"),
).match({
  ok: (parsed) => parsed[0] ?? expect.fail("no app registration vector"),
  err: (error) => expect.fail(error.message),
});

const changeAt = (index: number): AppChangeVector =>
  changes[index] ?? expect.fail(`no app change vector ${index}`);

const lower = changeAt(0);
const raise = changeAt(1);
const moveBack = changeAt(2);
const overLimit = changeAt(4);
const otherKey = changeAt(5);

const GHOST_PASS = lower.ghostPass;
const EFFECTIVE_AT = 1_800_086_400n;

type StoredApp = {
  readonly feeRecipient: Hex;
  readonly feeBps: number;
  readonly nonce: bigint;
  readonly pending: { readonly feeBps: number; readonly effectiveAt: bigint };
};

const noPending = { feeBps: 0, effectiveAt: 0n };

const registered: StoredApp = {
  feeRecipient: registration.feeRecipient,
  feeBps: 30,
  nonce: 1n,
  pending: noPending,
};

const localChain = (ghostPass: Hex | undefined): GhostChain => ({
  ...xLayerTestnet,
  id: 31_337,
  name: "Local",
  contracts:
    ghostPass === undefined
      ? { multicall3: xLayerTestnet.contracts.multicall3 }
      : { multicall3: xLayerTestnet.contracts.multicall3, ghostPass: { address: ghostPass } },
});

type RpcCall = { readonly method: string; readonly params?: ReadonlyArray<unknown> };

type Answer = string | ReadonlyArray<string>;

type Answers = Readonly<Record<string, (call: RpcCall) => Promise<Answer>>>;

const callData = (call: RpcCall): Hex => {
  const [request] = call.params ?? [];
  return typeof request === "object" &&
    request !== null &&
    "data" in request &&
    typeof request.data === "string" &&
    request.data.startsWith("0x")
    ? `0x${request.data.slice(2)}`
    : expect.fail("eth_call has no data");
};

const reverted = (data: Hex) =>
  Promise.reject(Object.assign(new Error("execution reverted"), { code: 3, data }));

const unknownApp = (appId: bigint) =>
  reverted(encodeErrorResult({ abi: ghostPassAbi, errorName: "UnknownApp", args: [appId] }));

const ghostPassReads =
  (stored: StoredApp | undefined) =>
  (call: RpcCall): Promise<Answer> => {
    const decoded = decodeFunctionData({ abi: ghostPassAbi, data: callData(call) });
    if (stored === undefined) {
      return unknownApp(1n);
    }
    switch (decoded.functionName) {
      case "app":
        return Promise.resolve(
          encodeFunctionResult({
            abi: ghostPassAbi,
            functionName: "app",
            result: {
              name: registration.appName,
              feeRecipient: stored.feeRecipient,
              feeBps: stored.feeBps,
              nonce: stored.nonce,
              publicKeyHash: registration.publicKeyHash,
            },
          }),
        );
      case "pendingFeeIncrease":
        return Promise.resolve(
          encodeFunctionResult({
            abi: ghostPassAbi,
            functionName: "pendingFeeIncrease",
            result: stored.pending,
          }),
        );
      case "appIdOfPublicKeyHash":
      case "changeApp":
      case "ownerOf":
      case "registerApp":
        return expect.fail(`unexpected GhostPass read ${decoded.functionName}`);
    }
  };

const clientWith = (answers: Answers, chain: GhostChain = localChain(GHOST_PASS)) => {
  const calls: Array<string> = [];
  const request = (call: RpcCall): Promise<Answer> => {
    calls.push(call.method);
    const answer = answers[call.method];
    return answer === undefined
      ? Promise.reject(new Error(`unexpected ${call.method}`))
      : answer(call);
  };
  return { calls, client: createGhostClient({ chain, transport: custom({ request }) }) };
};

const chainWith = (stored: StoredApp | undefined) =>
  clientWith({ eth_call: ghostPassReads(stored) });

const bytes = (hex: string): Uint8Array => Uint8Array.from(Buffer.from(hex.slice(2), "hex"));

const parametersOf = (vector: AppChangeVector): PrepareAppChangeParameters => ({
  appKey: deriveAppKey(bytes(vector.bagSeed), vector.appKeyIndex),
  appId: Number(vector.appId),
  feeRecipient: vector.feeRecipient,
  feeBps: vector.feeBps,
});

const rejectionOf = <Value>(run: () => Promise<Value>): Promise<GhostBagsError> =>
  run().then(
    () => expect.fail("the action should reject"),
    (error: unknown) =>
      isGhostBagsError(error) ? error : expect.fail(`not a Ghost Bags error: ${String(error)}`),
  );

describe("getApp", () => {
  it("reads the fee that GhostPass uses now and the pending fee increase", async () => {
    const { client } = chainWith({
      ...registered,
      feeBps: 10,
      nonce: 3n,
      pending: { feeBps: 20, effectiveAt: EFFECTIVE_AT },
    });

    const app = await getApp(client, { appId: 1 });

    expect(app).toStrictEqual({
      appId: 1,
      name: registration.appName,
      feeRecipient: getAddress(registration.feeRecipient),
      feeBps: 10,
      nonce: 3n,
      publicKeyHash: registration.publicKeyHash,
      pendingFeeIncrease: { feeBps: 20, effectiveAt: EFFECTIVE_AT },
    });
  });

  it("has no pending fee increase when GhostPass has none", async () => {
    const { client } = chainWith(registered);

    expect((await getApp(client, { appId: 1 })).pendingFeeIncrease).toBeUndefined();
  });

  it("rejects an App ID that GhostPass does not know", async () => {
    const { client } = chainWith(undefined);

    const error = await rejectionOf(() => getApp(client, { appId: 1 }));

    expect(error).toMatchObject({ _tag: "UnknownAppError", appId: 1 });
  });
});

describe("prepareAppChange", () => {
  it("signs a fee decrease over the stored nonce, and the fee is used at once", async () => {
    const { client } = chainWith(registered);

    const plan = await prepareAppChange(client, parametersOf(lower));

    expect(plan).toMatchObject({
      ghostPass: GHOST_PASS,
      account: undefined,
      appId: 1,
      nonce: 1n,
      feeRecipient: lower.feeRecipient,
      feeBps: 10,
      feeTiming: "now",
      publicKey: lower.publicKey,
      digest: lower.digest,
      signature: lower.signature,
    });
    expect(plan.current.feeBps).toBe(30);
  });

  it("says that a fee increase waits 24 hours", async () => {
    const { client } = chainWith({ ...registered, feeBps: 10, nonce: 2n });

    const plan = await prepareAppChange(client, parametersOf(raise));

    expect(plan).toMatchObject({ nonce: 2n, feeBps: 20, feeTiming: "after24Hours" });
    expect(plan.signature).toBe(raise.signature);
  });

  it("keeps the pending fee increase when only the recipient changes", async () => {
    const { client } = chainWith({
      feeRecipient: raise.feeRecipient,
      feeBps: 10,
      nonce: 3n,
      pending: { feeBps: 20, effectiveAt: EFFECTIVE_AT },
    });

    const plan = await prepareAppChange(client, {
      appKey: deriveAppKey(bytes(moveBack.bagSeed), 0),
      appId: 1,
      feeRecipient: moveBack.feeRecipient,
    });

    expect(plan).toMatchObject({ feeBps: 20, feeTiming: "atPendingIncrease" });
    expect(plan.signature).toBe(moveBack.signature);
  });

  it("keeps the fee recipient when only the fee changes", async () => {
    const { client } = chainWith(registered);

    const plan = await prepareAppChange(client, {
      appKey: deriveAppKey(bytes(lower.bagSeed), 0),
      appId: 1,
      feeBps: 10,
    });

    expect(plan.feeRecipient).toBe(getAddress(registration.feeRecipient));
    expect(plan.signature).toBe(lower.signature);
  });

  it("rejects a fee of 31 basis points before it calls the chain", async () => {
    const { calls, client } = chainWith(registered);

    const error = await rejectionOf(() => prepareAppChange(client, parametersOf(overLimit)));

    expect(error).toMatchObject({ _tag: "InvalidAppFeeError", feeBps: 31, maxFeeBps: 30 });
    expect(calls).toStrictEqual([]);
  });

  it("rejects an App key that is not the key of the App", async () => {
    const { client } = chainWith(registered);

    const error = await rejectionOf(() => prepareAppChange(client, parametersOf(otherKey)));

    expect(error).toMatchObject({ _tag: "WrongAppKeyError", appId: 1 });
  });

  it("rejects a bad fee recipient address", async () => {
    const { client } = chainWith(registered);

    const error = await rejectionOf(() =>
      prepareAppChange(client, { ...parametersOf(lower), feeRecipient: "0x1234" }),
    );

    expect(error).toMatchObject({ _tag: "InvalidAppChangeError", field: "feeRecipient" });
  });

  it("rejects an App ID that GhostPass does not know", async () => {
    const { client } = chainWith(undefined);

    const error = await rejectionOf(() => prepareAppChange(client, parametersOf(lower)));

    expect(error).toMatchObject({ _tag: "UnknownAppError", appId: 1 });
  });

  it("rejects on a chain with no GhostPass", async () => {
    const { client } = clientWith({}, localChain(undefined));

    const error = await rejectionOf(() => prepareAppChange(client, parametersOf(lower)));

    expect(error).toMatchObject({ _tag: "ContractNotDeployedError", contract: "ghostPass" });
  });
});

const plan = async (): Promise<AppChangePlan> =>
  prepareAppChange(chainWith(registered).client, {
    ...parametersOf(lower),
    account: "0x00000000000000000000000000000000000b0b01",
  });

describe("submitAppChange", () => {
  it("rejects a replayed change with the revert reason before it sends anything", async () => {
    const { calls, client } = clientWith({
      eth_call: () =>
        reverted(
          encodeErrorResult({ abi: ghostPassAbi, errorName: "WrongNonce", args: [1n, 1n, 2n] }),
        ),
    });

    const error = await rejectionOf(async () => submitAppChange(client, await plan()));

    expect(error).toMatchObject({ _tag: "AppChangeRejectedError", reason: "WrongNonce" });
    expect(calls).not.toContain("eth_sendTransaction");
  });

  it("rejects with a WalletRejectedError when the wallet rejects the transaction", async () => {
    const { client } = clientWith({
      eth_call: async () => "0x",
      eth_chainId: async () => "0x7a69",
      eth_estimateGas: async () => "0x100000",
      eth_sendTransaction: () =>
        Promise.reject(Object.assign(new Error("User rejected the request."), { code: 4001 })),
    });

    const error = await rejectionOf(async () => submitAppChange(client, await plan()));

    expect(error._tag).toBe("WalletRejectedError");
  });

  it("asks the wallet for an account when the plan has none", async () => {
    const { calls, client } = clientWith({ eth_accounts: async () => [] });
    const withoutAccount = { ...(await plan()), account: undefined };

    const error = await rejectionOf(() => submitAppChange(client, withoutAccount));

    expect(error._tag).toBe("NoWalletAccountError");
    expect(calls).toStrictEqual(["eth_accounts"]);
  });
});
