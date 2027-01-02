import { readFileSync } from "node:fs";
import { parseAccountExecuteVectors } from "@ghostbags/crypto";
import type { AccountExecuteVector } from "@ghostbags/crypto";
import {
  encodeFunctionResult,
  getAddress,
  keccak256,
  parseAbi,
  toEventSelector,
  toFunctionSelector,
} from "viem";
import type { Hex } from "viem";
import { describe, expect, it } from "vite-plus/test";
import {
  getGhostAccount,
  prepareDeployGhostAccount,
  prepareGhostAccountExecute,
  submitDeployGhostAccount,
  submitGhostAccountExecute,
} from "../src/actions/index.ts";
import { xLayerTestnet } from "../src/chains/index.ts";
import type { GhostChain } from "../src/chains/index.ts";
import { createGhostClient, custom, deriveAccountKey, isGhostBagsError } from "../src/index.ts";
import type { GhostBagsError } from "../src/index.ts";

const vectors = parseAccountExecuteVectors(
  readFileSync(new URL("../../../vectors/account-executes.json", import.meta.url), "utf8"),
).match({
  ok: (parsed) => parsed,
  err: (error) => expect.fail(error.message),
});

const vectorAt = (index: number): AccountExecuteVector =>
  vectors[index] ?? expect.fail(`no account execute vector ${index}`);

const tokenCall = vectorAt(0);
const nativeCall = vectorAt(1);
const ACCOUNT = getAddress(tokenCall.account);

const FACTORY = "0xfac0000000000000000000000000000000000001";
const PAYER = "0x00000000000000000000000000000000000fee01";
const TX_HASH = `0x${"ab".repeat(32)}`;

const bytes = (hex: string): Uint8Array => Uint8Array.from(Buffer.from(hex.slice(2), "hex"));

const keyOf = (vector: AccountExecuteVector) =>
  deriveAccountKey(bytes(vector.bagSeed), vector.accountKeyIndex);

const localChain = (factory: Hex | undefined): GhostChain => ({
  ...xLayerTestnet,
  id: 31_337,
  name: "Local",
  contracts:
    factory === undefined
      ? { multicall3: xLayerTestnet.contracts.multicall3 }
      : {
          multicall3: xLayerTestnet.contracts.multicall3,
          ghostAccountFactory: { address: factory },
        },
});

const ABI = parseAbi([
  "function accountAddress(bytes32 publicKeyHash) view returns (address)",
  "function nonce() view returns (uint256)",
  "function deploy(bytes32 publicKeyHash) returns (address account)",
  "function execute((address to, uint256 value, bytes data) call, uint256 callNonce, bytes signature) returns (bytes result)",
]);

const ACCOUNT_DEPLOYED_TOPIC = toEventSelector("AccountDeployed(address,bytes32)");
const EXECUTED_TOPIC = toEventSelector("Executed(uint256,address,uint256,bytes32)");
const WRONG_NONCE_SELECTOR = toFunctionSelector("WrongNonce(uint256,uint256)").slice(2);

type RpcRequest = { readonly method: string; readonly params?: ReadonlyArray<unknown> };

type Chain = {
  readonly deployed: boolean;
  readonly nonce: bigint;
  readonly sendTransaction?: () => Promise<string>;
  readonly receipt?: () => Receipt;
  readonly callReverts?: Hex;
};

type Receipt = ReturnType<typeof receiptWith>;

type RpcAnswer = string | null | Receipt;

type CallInput = { readonly to?: string; readonly data?: string };

const isCallInput = (value: unknown): value is CallInput =>
  typeof value === "object" && value !== null;

const ACCOUNT_ADDRESS_SELECTOR = toFunctionSelector("accountAddress(bytes32)");
const NONCE_SELECTOR = toFunctionSelector("nonce()");
const DEPLOY_SELECTOR = toFunctionSelector("deploy(bytes32)");

const answerCall = (chain: Chain, input: CallInput): Promise<RpcAnswer> => {
  const selector = input.data?.slice(0, 10);
  if (selector === ACCOUNT_ADDRESS_SELECTOR) {
    return Promise.resolve(
      encodeFunctionResult({ abi: ABI, functionName: "accountAddress", result: tokenCall.account }),
    );
  }
  if (selector === NONCE_SELECTOR) {
    return Promise.resolve(
      encodeFunctionResult({ abi: ABI, functionName: "nonce", result: chain.nonce }),
    );
  }
  if (chain.callReverts !== undefined) {
    return Promise.reject(
      Object.assign(new Error("execution reverted"), { code: 3, data: chain.callReverts }),
    );
  }
  return Promise.resolve(
    selector === DEPLOY_SELECTOR
      ? encodeFunctionResult({ abi: ABI, functionName: "deploy", result: tokenCall.account })
      : encodeFunctionResult({ abi: ABI, functionName: "execute", result: "0x" }),
  );
};

const fakeChain = (chain: Chain) => {
  const calls: Array<string> = [];
  const request = ({ method, params }: RpcRequest): Promise<RpcAnswer> => {
    calls.push(method);
    switch (method) {
      case "eth_chainId":
        return Promise.resolve("0x7a69");
      case "eth_call": {
        const input = params?.[0];
        return isCallInput(input)
          ? answerCall(chain, input)
          : Promise.reject(new Error("bad call"));
      }
      case "eth_getCode":
        return Promise.resolve(chain.deployed ? "0x6080" : "0x");
      case "eth_estimateGas":
        return Promise.resolve("0x100000");
      case "eth_sendTransaction":
        return chain.sendTransaction?.() ?? Promise.resolve(TX_HASH);
      case "eth_getTransactionReceipt":
        return Promise.resolve(chain.receipt?.() ?? null);
      case "eth_blockNumber":
        return Promise.resolve("0x10");
      default:
        return Promise.reject(new Error(`unexpected ${method}`));
    }
  };
  return {
    calls,
    client: createGhostClient({ chain: localChain(FACTORY), transport: custom({ request }) }),
  };
};

const receiptWith = (logs: ReadonlyArray<unknown>, status = "0x1") => ({
  transactionHash: TX_HASH,
  transactionIndex: "0x0",
  blockHash: `0x${"cd".repeat(32)}`,
  blockNumber: "0x10",
  from: PAYER,
  to: FACTORY,
  cumulativeGasUsed: "0x1",
  gasUsed: "0x1",
  effectiveGasPrice: "0x1",
  contractAddress: null,
  logs,
  logsBloom: `0x${"00".repeat(256)}`,
  status,
  type: "0x2",
});

const logOf = (address: Hex, topics: ReadonlyArray<Hex>, data: Hex = "0x") => ({
  address,
  topics,
  data,
  blockHash: `0x${"cd".repeat(32)}`,
  blockNumber: "0x10",
  transactionHash: TX_HASH,
  transactionIndex: "0x0",
  logIndex: "0x0",
  removed: false,
});

const word = (value: bigint | Hex): Hex =>
  typeof value === "bigint"
    ? `0x${value.toString(16).padStart(64, "0")}`
    : `0x${value.slice(2).padStart(64, "0")}`;

const rejectionOf = <Value>(run: () => Promise<Value>): Promise<GhostBagsError> =>
  run().then(
    () => expect.fail("the action should reject"),
    (error: unknown) =>
      isGhostBagsError(error) ? error : expect.fail(`not a Ghost Bags error: ${String(error)}`),
  );

describe("deriveAccountKey", () => {
  it("gives the key of the vectors for the label ghostbags/account/mldsa/{n}", () => {
    const key = keyOf(tokenCall);

    expect(Buffer.from(key.publicKey).toString("hex")).toBe(tokenCall.publicKey.slice(2));
    expect(key.publicKeyHash).toBe(tokenCall.publicKeyHash);
  });

  it("rejects a key number that is not a u32", () => {
    expect(() => deriveAccountKey(bytes(tokenCall.bagSeed), -1)).toThrow(
      expect.objectContaining({ _tag: "InvalidAccountKeyIndexError" }),
    );
  });
});

describe("getGhostAccount", () => {
  it("gives the address of an account that is not deployed yet, with nonce 0", async () => {
    const { client } = fakeChain({ deployed: false, nonce: 9n });

    const account = await getGhostAccount(client, { accountKey: keyOf(tokenCall) });

    expect(account).toStrictEqual({
      address: ACCOUNT,
      publicKeyHash: tokenCall.publicKeyHash,
      deployed: false,
      nonce: 0n,
    });
  });

  it("reads the nonce of a deployed account", async () => {
    const { client } = fakeChain({ deployed: true, nonce: 4n });

    const account = await getGhostAccount(client, { accountKey: keyOf(tokenCall) });

    expect(account).toMatchObject({ deployed: true, nonce: 4n });
  });

  it("rejects on a chain with no GhostAccount factory", async () => {
    const client = createGhostClient({
      chain: localChain(undefined),
      transport: custom({ request: () => Promise.reject(new Error("no call expected")) }),
    });

    const error = await rejectionOf(() =>
      getGhostAccount(client, { accountKey: keyOf(tokenCall) }),
    );

    expect(error).toMatchObject({
      _tag: "ContractNotDeployedError",
      contract: "ghostAccountFactory",
      chainId: 31_337,
    });
  });
});

describe("prepareDeployGhostAccount and submitDeployGhostAccount", () => {
  it("plans the deploy of the account address", async () => {
    const { client } = fakeChain({ deployed: false, nonce: 0n });

    const plan = await prepareDeployGhostAccount(client, {
      accountKey: keyOf(tokenCall),
      account: PAYER,
    });

    expect(plan).toStrictEqual({
      factory: FACTORY,
      ghostAccount: ACCOUNT,
      publicKeyHash: tokenCall.publicKeyHash,
      account: PAYER,
    });
  });

  it("refuses an account that is already deployed", async () => {
    const { client } = fakeChain({ deployed: true, nonce: 0n });

    const error = await rejectionOf(() =>
      prepareDeployGhostAccount(client, { accountKey: keyOf(tokenCall) }),
    );

    expect(error).toMatchObject({
      _tag: "GhostAccountAlreadyDeployedError",
      ghostAccount: ACCOUNT,
    });
  });

  it("returns the account when the AccountDeployed event is in the receipt", async () => {
    const { client } = fakeChain({
      deployed: false,
      nonce: 0n,
      receipt: () =>
        receiptWith([
          logOf(FACTORY, [
            ACCOUNT_DEPLOYED_TOPIC,
            word(tokenCall.account),
            tokenCall.publicKeyHash,
          ]),
        ]),
    });
    const plan = await prepareDeployGhostAccount(client, {
      accountKey: keyOf(tokenCall),
      account: PAYER,
    });

    const deployed = await submitDeployGhostAccount(client, plan);

    expect(deployed).toStrictEqual({
      ghostAccount: ACCOUNT,
      transactionHash: TX_HASH,
      blockNumber: 16n,
    });
  });

  it("rejects with GhostAccountFailedError when the transaction reverts", async () => {
    const { client } = fakeChain({
      deployed: false,
      nonce: 0n,
      receipt: () => receiptWith([], "0x0"),
    });
    const plan = await prepareDeployGhostAccount(client, {
      accountKey: keyOf(tokenCall),
      account: PAYER,
    });

    const error = await rejectionOf(() => submitDeployGhostAccount(client, plan));

    expect(error).toMatchObject({ _tag: "GhostAccountFailedError", transactionHash: TX_HASH });
  });
});

describe("prepareGhostAccountExecute", () => {
  it.each([tokenCall, nativeCall].map((vector) => [vector.name, vector] as const))(
    "signs the execute digest of the vectors: %s",
    async (_name, vector) => {
      const { client } = fakeChain({ deployed: true, nonce: BigInt(vector.nonce) });

      const plan = await prepareGhostAccountExecute(client, {
        accountKey: keyOf(vector),
        to: vector.to,
        value: BigInt(vector.value),
        data: vector.data,
        account: PAYER,
      });

      expect(plan).toStrictEqual({
        ghostAccount: getAddress(vector.account),
        call: { to: vector.to, value: BigInt(vector.value), data: vector.data },
        nonce: BigInt(vector.nonce),
        digest: vector.digest,
        publicKey: vector.publicKey,
        signature: vector.signature,
        account: PAYER,
      });
    },
  );

  it("sends no value and no data when they are not given", async () => {
    const { client } = fakeChain({ deployed: true, nonce: 0n });

    const plan = await prepareGhostAccountExecute(client, {
      accountKey: keyOf(tokenCall),
      to: tokenCall.to,
    });

    expect(plan.call).toStrictEqual({ to: tokenCall.to, value: 0n, data: "0x" });
  });

  it("refuses an account that is not deployed yet", async () => {
    const { client } = fakeChain({ deployed: false, nonce: 0n });

    const error = await rejectionOf(() =>
      prepareGhostAccountExecute(client, { accountKey: keyOf(tokenCall), to: tokenCall.to }),
    );

    expect(error).toMatchObject({
      _tag: "GhostAccountNotDeployedError",
      ghostAccount: ACCOUNT,
    });
  });

  it.each([
    ["to", { to: "0x1234" }],
    ["value", { to: tokenCall.to, value: -1n }],
    ["data", { to: tokenCall.to, data: "0xabc" }],
  ] as const)("refuses a bad %s before it signs", async (field, call) => {
    const { client } = fakeChain({ deployed: true, nonce: 0n });

    const error = await rejectionOf(() =>
      prepareGhostAccountExecute(client, { accountKey: keyOf(tokenCall), ...call }),
    );

    expect(error).toMatchObject({ _tag: "InvalidGhostAccountCallError", field });
  });
});

const plannedCall = async (chain: Chain) => {
  const fake = fakeChain(chain);
  const plan = await prepareGhostAccountExecute(fake.client, {
    accountKey: keyOf(tokenCall),
    to: tokenCall.to,
    data: tokenCall.data,
    account: PAYER,
  });
  return { ...fake, plan };
};

describe("submitGhostAccountExecute", () => {
  it("returns the transaction when the Executed event of the nonce is in the receipt", async () => {
    const { client, plan } = await plannedCall({
      deployed: true,
      nonce: 0n,
      receipt: () =>
        receiptWith([
          logOf(
            tokenCall.account,
            [EXECUTED_TOPIC, word(0n), word(tokenCall.to)],
            `0x${"00".repeat(32)}${keccak256(tokenCall.data).slice(2)}`,
          ),
        ]),
    });

    const executed = await submitGhostAccountExecute(client, plan);

    expect(executed).toStrictEqual({ transactionHash: TX_HASH, blockNumber: 16n, nonce: 0n });
  });

  it("rejects with GhostAccountRejectedError and sends nothing when the call would revert", async () => {
    const { client, plan, calls } = await plannedCall({
      deployed: true,
      nonce: 0n,
      callReverts: `0x${WRONG_NONCE_SELECTOR}${word(0n).slice(2)}${word(1n).slice(2)}`,
    });

    const error = await rejectionOf(() => submitGhostAccountExecute(client, plan));

    expect(error).toMatchObject({ _tag: "GhostAccountRejectedError", reason: "WrongNonce" });
    expect(calls).not.toContain("eth_sendTransaction");
  });

  it("rejects with WalletRejectedError when the wallet rejects the transaction", async () => {
    const { client, plan } = await plannedCall({
      deployed: true,
      nonce: 0n,
      sendTransaction: () =>
        Promise.reject(Object.assign(new Error("User rejected the request."), { code: 4001 })),
    });

    const error = await rejectionOf(() => submitGhostAccountExecute(client, plan));

    expect(error._tag).toBe("WalletRejectedError");
  });
});
