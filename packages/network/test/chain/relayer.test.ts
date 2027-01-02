import { setTimeout as sleep } from "node:timers/promises";
import type { Address, Hex } from "viem";
import {
  createPublicClient,
  createTestClient,
  createWalletClient,
  hexToBytes,
  http,
  keccak256,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { foundry } from "viem/chains";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vite-plus/test";
import { encodeVerifyInput, verifyInput } from "xlayer-pqc/ml-dsa";
import { chainSender, loadRelayerConfig, runRelayer } from "../../src/index.ts";
import type {
  PendingResult,
  ReceiveOutcome,
  RelayerConfig,
  RunningRelayer,
  SendResult,
} from "../../src/index.ts";
import { committed, startCommittee, stopAll, stopped } from "../committee-nodes.ts";
import { TEST_NODES } from "../committee-keys.ts";
import { TEST_POOL } from "../result-fields.ts";
import { committeeVerifierCall } from "./committee-verifier-call.ts";
import type { Anvil } from "./anvil.ts";
import { anvilPort, startAnvil } from "./anvil.ts";
import {
  COMMITTEE_VERIFIER_ABI,
  ML_DSA_65_PRECOMPILE,
  readArtifact,
  stubAcceptSlot,
} from "./contracts.ts";

const ACCEPTED: Hex = `0x${"00".repeat(31)}01`;
const RELAYER_KEY: Hex = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d";
const RELAYER_ADDRESS = privateKeyToAccount(RELAYER_KEY).address;

type Chain = {
  readonly verifier: Address;
  readonly rpcUrl: string;
};

let chain: Chain | undefined;
let started: Anvil | undefined;

const ready = (): Chain => chain ?? expect.fail("The local chain did not start.");

const clients = (rpcUrl: string) => ({
  public: createPublicClient({ chain: foundry, transport: http(rpcUrl) }),
  test: createTestClient({ chain: foundry, mode: "anvil", transport: http(rpcUrl) }),
  wallet: createWalletClient({ chain: foundry, transport: http(rpcUrl) }),
});

const deployChain = async (anvil: Anvil): Promise<Chain> => {
  const stub = await readArtifact("PrecompileStub.sol", "PrecompileStub");
  const verifier = await readArtifact("CommitteeVerifier.sol", "CommitteeVerifier");
  if (stub.isErr() || verifier.isErr()) {
    return expect.fail(
      `${stub.isErr() ? stub.error : ""} ${verifier.isErr() ? verifier.error : ""}`,
    );
  }
  const { public: reader, test, wallet } = clients(anvil.rpcUrl);
  await test.setCode({
    address: ML_DSA_65_PRECOMPILE,
    bytecode: stub.value.deployedBytecode.object,
  });
  const [account] = await wallet.getAddresses();
  const [first, second, third] = TEST_NODES.map((node) => keccak256(node.publicKey));
  if (account === undefined || first === undefined || second === undefined || third === undefined) {
    return expect.fail("anvil needs an unlocked account and the test committee needs 3 keys.");
  }
  const hash = await wallet.deployContract({
    account,
    abi: COMMITTEE_VERIFIER_ABI,
    bytecode: verifier.value.bytecode.object,
    args: [[first, second, third]],
  });
  const receipt = await reader.waitForTransactionReceipt({ hash });
  return receipt.contractAddress === null || receipt.contractAddress === undefined
    ? expect.fail("CommitteeVerifier was not deployed.")
    : { verifier: receipt.contractAddress, rpcUrl: anvil.rpcUrl };
};

beforeAll(async () => {
  const port = anvilPort();
  if (port === undefined) {
    return expect.fail("Set ANVIL_PORT to a free port for the local chain.");
  }
  const anvil = await startAnvil(port);
  if (anvil.isErr()) {
    return expect.fail(anvil.error);
  }
  started = anvil.value;
  chain = await deployChain(anvil.value);
  return undefined;
}, 30_000);

const relayers: Array<RunningRelayer> = [];

afterEach(async () => {
  await Promise.all(relayers.splice(0).map((relayer) => relayer.close()));
  await stopAll();
});

afterAll(async () => {
  await started?.stop();
});

const acceptSignaturesOnStub = async (result: PendingResult): Promise<void> => {
  for (const signed of result.signatures) {
    const input = encodeVerifyInput(
      hexToBytes(signed.publicKey),
      hexToBytes(signed.signature),
      hexToBytes(result.digest),
    );
    expect(verifyInput(input)).toBe(true);
    await clients(ready().rpcUrl).test.setStorageAt({
      address: ML_DSA_65_PRECOMPILE,
      index: stubAcceptSlot(input),
      value: ACCEPTED,
    });
  }
};

const relayerConfig = (feedUrls: readonly [string, string]): RelayerConfig => {
  const config = loadRelayerConfig({
    RELAYER_KEY,
    RELAYER_FEED_URLS: feedUrls.join(","),
    RELAYER_POOL_ADDRESS: TEST_POOL,
    RELAYER_RETRY_MS: "50",
    RPC_URL: ready().rpcUrl,
    PORT: "0",
  });
  return config.isOk() ? config.value : expect.fail(config.error.message);
};

type Setup = {
  readonly config: RelayerConfig;
  readonly send: SendResult;
};

const setup = (feedUrls: readonly [string, string]): Setup => {
  const config = relayerConfig(feedUrls);
  return {
    config,
    send: chainSender({
      rpcUrl: config.rpcUrl,
      account: config.account,
      call: committeeVerifierCall(ready().verifier),
    }),
  };
};

const throughStub =
  (send: SendResult): SendResult =>
  async (result) => {
    await acceptSignaturesOnStub(result);
    return send(result);
  };

type Relay = {
  readonly relayer: RunningRelayer;
  readonly outcomes: () => ReadonlyArray<ReceiveOutcome>;
};

const relay = async (feedUrls: readonly [string, string]): Promise<Relay> => {
  const outcomes: Array<ReceiveOutcome> = [];
  const { config, send } = setup(feedUrls);
  const running = await runRelayer(config, throughStub(send), (outcome) => {
    outcomes.push(outcome);
  });
  if (running.isErr()) {
    return expect.fail(running.error.message);
  }
  relayers.push(running.value);
  return { relayer: running.value, outcomes: () => outcomes };
};

const WAIT_STEP_MS = 20;
const WAIT_LIMIT_MS = 10_000;

const eventually = async (check: () => boolean, what: string): Promise<void> => {
  for (let waited = 0; waited < WAIT_LIMIT_MS; waited += WAIT_STEP_MS) {
    if (check()) {
      return;
    }
    await sleep(WAIT_STEP_MS);
  }
  expect.fail(`Timed out: ${what}`);
};

const connected = (relayer: RunningRelayer, count: number): Promise<void> =>
  eventually(
    () => relayer.status().feeds.filter((feed) => feed.connected).length === count,
    `${count} feeds connected`,
  );

const sentCount = (): Promise<number> =>
  clients(ready().rpcUrl).public.getTransactionCount({ address: RELAYER_ADDRESS });

const urlOf = (port: number): string => `http://127.0.0.1:${port}`;

const sentHashes = (outcomes: ReadonlyArray<ReceiveOutcome>): ReadonlyArray<Hex> =>
  outcomes.flatMap((outcome) => (outcome.status === "sent" ? [outcome.txHash] : []));

describe("the relayer on a local chain", () => {
  it("sends a signed result from the feed, and CommitteeVerifier accepts it", async () => {
    const before = await sentCount();
    const { leader, nodes } = await startCommittee();
    const { relayer, outcomes } = await relay([urlOf(leader.port), urlOf(nodes[2]?.port ?? 0)]);
    await connected(relayer, 2);
    await committed(leader, "shield-1");
    await eventually(() => relayer.status().lastLandedNonce === 0n, "nonce 0 landed");
    const [txHash] = sentHashes(outcomes());
    const reader = clients(ready().rpcUrl).public;
    const receipt = await reader.getTransactionReceipt({ hash: txHash ?? expect.fail("No tx.") });
    expect(receipt.status).toBe("success");
    expect(receipt.from.toLowerCase()).toBe(RELAYER_ADDRESS.toLowerCase());
    expect(receipt.to?.toLowerCase()).toBe(ready().verifier.toLowerCase());
    expect(await sentCount()).toBe(before + 1);
  });

  it("still sends the results when one feed is down", async () => {
    const before = await sentCount();
    const { leader, nodes } = await startCommittee();
    const { relayer } = await relay([await stopped(), urlOf(nodes[3]?.port ?? 0)]);
    await connected(relayer, 1);
    await committed(leader, "shield-1");
    await committed(leader, "shield-2");
    await eventually(() => relayer.status().lastLandedNonce === 1n, "nonce 1 landed");
    expect(await sentCount()).toBe(before + 2);
  });

  it("sends one transaction for each result, though both feeds give it", async () => {
    const before = await sentCount();
    const { leader, nodes } = await startCommittee();
    const { relayer, outcomes } = await relay([urlOf(leader.port), urlOf(nodes[2]?.port ?? 0)]);
    await connected(relayer, 2);
    await committed(leader, "shield-1");
    await committed(leader, "shield-2");
    await eventually(() => relayer.status().lastLandedNonce === 1n, "nonce 1 landed");
    await eventually(() => outcomes().length === 4, "4 copies received");
    expect(await sentCount()).toBe(before + 2);
    expect(outcomes().filter((outcome) => outcome.status === "skipped")).toHaveLength(2);
  });

  it("sends no transaction for a result that CommitteeVerifier refuses", async () => {
    const before = await sentCount();
    const { send } = setup([await stopped(), await stopped()]);
    const [node1, node2] = TEST_NODES;
    const forged: PendingResult = {
      fields: {
        chainId: 31_337n,
        pool: TEST_POOL,
        kind: "commitShields",
        proofHash: `0x${"11".repeat(32)}`,
        publicData: "0x",
        oldRoot: `0x${"00".repeat(48)}`,
        newRoot: `0x${"22".repeat(48)}`,
        nonce: 9n,
      },
      digest: `0x${"33".repeat(32)}`,
      signatures: [node1, node2].map((node) => ({
        nodeId: node.nodeId,
        publicKey: node.publicKey,
        signature: `0x${"ab".repeat(3309)}`,
      })),
    };
    const sent = await send(forged);
    expect(sent.isErr() && sent.error._tag).toBe("SendTransactionError");
    expect(await sentCount()).toBe(before);
  });
});
