import { readFileSync } from "node:fs";
import {
  concatHex,
  createPublicClient,
  createTestClient,
  createWalletClient,
  encodeAbiParameters,
  http as viemHttp,
  keccak256,
} from "viem";
import type { Address, Hex } from "viem";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import { prepareRegisterApp, submitRegisterApp } from "../src/actions/index.ts";
import type { RegisterAppPlan } from "../src/actions/index.ts";
import { xLayerTestnet } from "../src/chains/index.ts";
import type { GhostChain } from "../src/chains/index.ts";
import { ghostPassAbi } from "../src/contracts/ghost-pass-abi.ts";
import { createGhostClient, deriveAppKey, http, isGhostBagsError } from "../src/index.ts";
import type { GhostBagsError, GhostClient } from "../src/index.ts";

const RPC = process.env["LOCAL_RPC"] ?? "";
const ML_DSA_65 = "0x786c617965720000000000000000000000000100";
const CONTRACTS_OUT = new URL("../../../contracts/out/", import.meta.url);

const artifactCode = (file: string, field: "bytecode" | "deployedBytecode"): Hex => {
  const text = readFileSync(new URL(file, CONTRACTS_OUT), "utf8");
  const match = new RegExp(`"${field}":\\{"object":"(0x[0-9a-f]+)"`).exec(text);
  return match?.[1] === undefined
    ? expect.fail(`no ${field} in ${file}`)
    : `0x${match[1].slice(2)}`;
};

const anvilChain = { ...xLayerTestnet, id: 31_337, name: "Anvil", testnet: true } as const;
const testClient = createTestClient({ chain: anvilChain, mode: "anvil", transport: viemHttp(RPC) });
const publicClient = createPublicClient({ chain: anvilChain, transport: viemHttp(RPC) });
const walletClient = createWalletClient({ chain: anvilChain, transport: viemHttp(RPC) });

const acceptInStub = (plan: RegisterAppPlan): Promise<void> =>
  testClient.setStorageAt({
    address: ML_DSA_65,
    index: keccak256(
      encodeAbiParameters(
        [{ type: "bytes32" }, { type: "uint256" }],
        [keccak256(concatHex([plan.publicKey, plan.signature, plan.digest])), 0n],
      ),
    ),
    value: `0x${"1".padStart(64, "0")}`,
  });

const rejectionOf = <Value>(run: () => Promise<Value>): Promise<GhostBagsError> =>
  run().then(
    () => expect.fail("the action should reject"),
    (error: unknown) =>
      isGhostBagsError(error) ? error : expect.fail(`not a Ghost Bags error: ${String(error)}`),
  );

const appKey = (index: number) => deriveAppKey(new Uint8Array(32).fill(0x09), index);

describe("register an App on a local chain with the precompile stub", () => {
  const state: { client?: GhostClient; ghostPass?: Address; holder?: Address } = {};

  beforeAll(async () => {
    expect(RPC, "set LOCAL_RPC to the URL of an anvil node").not.toBe("");
    const [deployer, holder] = await walletClient.getAddresses();
    const hash = await walletClient.deployContract({
      account: deployer ?? expect.fail("anvil has no accounts"),
      abi: ghostPassAbi,
      bytecode: artifactCode("GhostPass.sol/GhostPass.json", "bytecode"),
    });
    const receipt = await publicClient.waitForTransactionReceipt({ hash });
    await testClient.setCode({
      address: ML_DSA_65,
      bytecode: artifactCode("PrecompileStub.sol/PrecompileStub.json", "deployedBytecode"),
    });
    const ghostPass = receipt.contractAddress ?? expect.fail("GhostPass was not deployed");
    const chain: GhostChain = {
      ...anvilChain,
      contracts: { ...anvilChain.contracts, ghostPass: { address: ghostPass } },
    };
    state.client = createGhostClient({ chain, transport: http(RPC) });
    state.ghostPass = ghostPass;
    state.holder = holder ?? expect.fail("anvil has only 1 account");
  });

  const setup = () => ({
    client: state.client ?? expect.fail("no client"),
    ghostPass: state.ghostPass ?? expect.fail("no GhostPass"),
    holder: state.holder ?? expect.fail("no holder"),
  });

  it("registers an App and returns its App ID, and the holder gets the GhostPass", async () => {
    const { client, ghostPass, holder } = setup();
    const plan = await prepareRegisterApp(client, {
      appKey: appKey(0),
      account: holder,
      name: "Local Wallet",
      feeRecipient: holder,
      feeBps: 30,
    });
    await acceptInStub(plan);

    const registered = await submitRegisterApp(client, plan);

    expect(registered.appId).toBe(1);
    expect(registered.transactionHash).toMatch(/^0x[0-9a-f]{64}$/);
    await expect(
      publicClient.readContract({
        address: ghostPass,
        abi: ghostPassAbi,
        functionName: "ownerOf",
        args: [1n],
      }),
    ).resolves.toBe(holder);
  });

  it("refuses a second App with the same App key", async () => {
    const { client, holder } = setup();

    const error = await rejectionOf(() =>
      prepareRegisterApp(client, {
        appKey: appKey(0),
        account: holder,
        name: "Local Wallet",
        feeRecipient: holder,
        feeBps: 30,
      }),
    );

    expect(error).toMatchObject({ _tag: "AppKeyAlreadyRegisteredError", appId: 1 });
  });

  it("rejects a registration whose signature the precompile refuses", async () => {
    const { client, holder } = setup();
    const plan = await prepareRegisterApp(client, {
      appKey: appKey(1),
      account: holder,
      name: "Unsigned Wallet",
      feeRecipient: holder,
      feeBps: 0,
    });

    const sent = await publicClient.getTransactionCount({ address: holder });

    const error = await rejectionOf(() => submitRegisterApp(client, plan));

    expect(error).toMatchObject({
      _tag: "AppRegistrationRejectedError",
      reason: "InvalidSignature",
    });
    await expect(publicClient.getTransactionCount({ address: holder })).resolves.toBe(sent);
  });
});
