import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { decodeTransactData, emptySubtrees, resultDigest } from "@ghostbags/crypto";
import type { Address, Hex } from "viem";
import { createPublicClient, createWalletClient, http, keccak256, parseAbi } from "viem";
import { foundry } from "viem/chains";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import {
  decodePendingResult,
  loadCryptoLibrary,
  startPoolVerifier,
  verifyRequestInput,
} from "../../src/index.ts";
import type {
  NodeId,
  PendingResult,
  PoolVerifierDeps,
  RunningPoolVerifier,
  PrivateSendRequest,
} from "../../src/index.ts";
import { TEST_NODES, verifierEnv } from "../committee-keys.ts";
import { stopped } from "../committee-nodes.ts";
import { makePrivateSends, NETWORK_FEE, SEND_ASSET, SEND_TOKEN } from "../private-sends.ts";
import type { PrivateSends } from "../private-sends.ts";
import type { Anvil } from "./anvil.ts";
import { anvilPort, startAnvil } from "./anvil.ts";
import { readArtifact } from "./contracts.ts";

const SETTINGS_ABI = parseAbi([
  "constructor(address token, (bool shieldsPaused, uint32 asset, uint16 protocolFeeBps, uint64 minShield, uint64 maxShield, uint64 poolCap) initial)",
  "function change((bool shieldsPaused, uint32 asset, uint16 protocolFeeBps, uint64 minShield, uint64 maxShield, uint64 poolCap) next)",
]);

const SEND_LIMITS = {
  protocolFeeBps: 10,
  minShield: 100_000n,
  maxShield: 100_000_000n,
  poolCap: 5_000_000_000n,
} as const;

const POOL_ABI = parseAbi([
  "constructor(bytes firstRoot, address settings)",
  "function commitNotes(bytes[] commitments, bytes[] memos, bytes newRoot)",
  "function spend(bytes[] nullifiers)",
  "function nonce() view returns (uint256)",
  "function currentRoot() view returns (bytes)",
]);

const SCRATCH = join(import.meta.dirname, "..", "..", ".vitest", "chain-verify");

type Setup = {
  readonly anvil: Anvil;
  readonly account: Address;
  readonly pool: Address;
  readonly settings: Address;
  readonly deployBlock: bigint;
  readonly sends: PrivateSends;
  readonly urls: readonly [string, string, string];
};

let setup: Setup | undefined;
const running: Array<{ readonly close: () => Promise<void> }> = [];

const ready = (): Setup => setup ?? expect.fail("The local chain did not start.");

const clients = (rpcUrl: string) => ({
  public: createPublicClient({ chain: foundry, transport: http(rpcUrl), pollingInterval: 50 }),
  wallet: createWalletClient({ chain: foundry, transport: http(rpcUrl) }),
});

const deployed = async (
  rpcUrl: string,
  hash: Hex,
): Promise<{ address: Address; block: bigint }> => {
  const receipt = await clients(rpcUrl).public.waitForTransactionReceipt({ hash });
  return receipt.contractAddress === null || receipt.contractAddress === undefined
    ? expect.fail("The contract was not deployed.")
    : { address: receipt.contractAddress, block: receipt.blockNumber };
};

const bytecodeOf = async (source: string, contract: string): Promise<Hex> =>
  (await readArtifact(source, contract)).match({
    ok: (artifact) => artifact.bytecode.object,
    err: (message) => expect.fail(message),
  });

const emptyRoot = (): Hex => `0x${emptySubtrees().unwrap()[20] ?? expect.fail("No e_20.")}`;

const sendTx = async (rpcUrl: string, hash: Hex): Promise<void> => {
  const receipt = await clients(rpcUrl).public.waitForTransactionReceipt({ hash });
  expect(receipt.status).toBe("success");
};

const landOnStub = async (result: PendingResult): Promise<void> => {
  const { anvil, account, pool } = ready();
  const { wallet } = clients(anvil.rpcUrl);
  const data = decodeTransactData(result.fields.publicData).unwrap();
  await sendTx(
    anvil.rpcUrl,
    await wallet.writeContract({
      account,
      chain: foundry,
      address: pool,
      abi: POOL_ABI,
      functionName: "spend",
      args: [[...data.nullifiers]],
    }),
  );
  await sendTx(
    anvil.rpcUrl,
    await wallet.writeContract({
      account,
      chain: foundry,
      address: pool,
      abi: POOL_ABI,
      functionName: "commitNotes",
      args: [[...data.commitments], [...data.memos], result.fields.newRoot],
    }),
  );
};

const QUIET: PoolVerifierDeps = { onCommit: () => undefined, onReadError: () => undefined };

const startNode = async (
  nodeId: NodeId,
  urls: ReadonlyArray<string>,
  base: Omit<Setup, "urls">,
  port: string,
): Promise<RunningPoolVerifier> => {
  await mkdir(SCRATCH, { recursive: true });
  const folder = await mkdtemp(join(SCRATCH, "node-"));
  const node = TEST_NODES[nodeId - 1] ?? expect.fail("No test node.");
  const started = await startPoolVerifier(
    verifierEnv(node, {
      PORT: port,
      RPC_URL: base.anvil.rpcUrl,
      VERIFIER_NODE_URLS: urls.join(","),
      VERIFIER_NONCE_FILE: join(folder, "nonce.json"),
      VERIFIER_COSIGN_TIMEOUT_MS: "20000",
      VERIFIER_POOL_ADDRESS: base.pool,
      VERIFIER_POOL_FROM_BLOCK: base.deployBlock.toString(),
      VERIFIER_POLL_MS: "50",
    }),
    QUIET,
  );
  const value = started.isOk() ? started.value : expect.fail(started.error.message);
  running.push(value);
  return value;
};

const deploy = async (anvil: Anvil): Promise<Omit<Setup, "urls">> => {
  const { wallet } = clients(anvil.rpcUrl);
  const [account] = await wallet.getAddresses();
  if (account === undefined) {
    return expect.fail("anvil has no unlocked account.");
  }
  const settings = await deployed(
    anvil.rpcUrl,
    await wallet.deployContract({
      account,
      abi: SETTINGS_ABI,
      bytecode: await bytecodeOf("ChangeablePoolSettings.sol", "ChangeablePoolSettings"),
      args: [SEND_TOKEN, { shieldsPaused: false, asset: SEND_ASSET, ...SEND_LIMITS }],
    }),
  );
  const pool = await deployed(
    anvil.rpcUrl,
    await wallet.deployContract({
      account,
      abi: POOL_ABI,
      bytecode: await bytecodeOf("TransactPoolStub.sol", "TransactPoolStub"),
      args: [emptyRoot(), settings.address],
    }),
  );
  const sends = makePrivateSends([NETWORK_FEE, NETWORK_FEE, NETWORK_FEE], {
    chainId: BigInt(foundry.id),
    pool: pool.address,
  });
  await sendTx(
    anvil.rpcUrl,
    await wallet.writeContract({
      account,
      chain: foundry,
      address: pool.address,
      abi: POOL_ABI,
      functionName: "commitNotes",
      args: [[...sends.leaves], sends.leaves.map((): Hex => `0x11${"00".repeat(100)}`), sends.root],
    }),
  );
  return {
    anvil,
    account,
    pool: pool.address,
    settings: settings.address,
    deployBlock: pool.block,
    sends,
  };
};

beforeAll(async () => {
  const port = anvilPort();
  if (port === undefined) {
    return expect.fail("Set ANVIL_PORT to a free port for the chain tests.");
  }
  (await loadCryptoLibrary()).unwrap();
  const anvil = (await startAnvil(port)).match({
    ok: (value) => value,
    err: (message) => expect.fail(message),
  });
  running.push({ close: anvil.stop });
  const base = await deploy(anvil);
  const leaderUrl = await stopped();
  const urls = [leaderUrl, "http://127.0.0.1:9", "http://127.0.0.1:9"];
  const node2 = await startNode(2, urls, base, "0");
  urls[1] = `http://127.0.0.1:${node2.port}`;
  const node3 = await startNode(3, urls, base, "0");
  urls[2] = `http://127.0.0.1:${node3.port}`;
  await startNode(1, urls, base, new URL(leaderUrl).port);
  const [url1 = "", url2 = "", url3 = ""] = urls;
  setup = { ...base, urls: [url1, url2, url3] };
}, 120_000);

afterAll(async () => {
  for (const service of running.splice(0).toReversed()) {
    await service.close();
  }
  await rm(SCRATCH, { recursive: true, force: true });
});

const send = (at: number): PrivateSendRequest =>
  ready().sends.requests[at] ?? expect.fail(`No send ${at}.`);

const postVerify = async (url: string, request: PrivateSendRequest) => {
  const response = await fetch(`${url}/verify`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(verifyRequestInput(request)),
  });
  const body: unknown = await response.json();
  return { status: response.status, body };
};

const isLanded = (body: unknown): boolean =>
  typeof body === "object" && body !== null && "status" in body && body.status === "landed";

const waitUntilLanded = async (proofHash: Hex): Promise<void> => {
  for (let attempt = 0; attempt < 200; attempt++) {
    const response = await fetch(`${ready().urls[0]}/status/${proofHash}`);
    const body: unknown = await response.json();
    if (isLanded(body)) {
      return;
    }
    await sleep(50);
  }
  expect.fail(`The proof ${proofHash} did not land.`);
};

const resultOf = (body: unknown): PendingResult =>
  decodePendingResult(
    typeof body === "object" && body !== null && "result" in body ? body.result : undefined,
  ).match({
    ok: (result) => result,
    err: () => expect.fail(`No result in ${JSON.stringify(body).slice(0, 300)}`),
  });

const poolRead = <T extends "nonce" | "currentRoot">(functionName: T) =>
  clients(ready().anvil.rpcUrl).public.readContract({
    address: ready().pool,
    abi: POOL_ABI,
    functionName,
  });

describe("POST /verify against a local chain", () => {
  it("gives a private send back with 3 signatures and lands it", async () => {
    const reply = await postVerify(ready().urls[0], send(0));
    expect(reply.status).toBe(200);
    const result = resultOf(reply.body);
    expect(result.signatures.map((signed) => signed.nodeId)).toEqual([1, 2, 3]);
    expect(result.digest).toBe(resultDigest(result.fields).unwrap());
    expect(result.fields.proofHash).toBe(keccak256(send(0).proof));
    expect(result.fields.nonce).toBe(1n);
    expect(result.fields.oldRoot).toBe(ready().sends.root);
    await landOnStub(result);
    await waitUntilLanded(result.fields.proofHash);
    expect(await poolRead("nonce")).toBe(2n);
    expect(await poolRead("currentRoot")).toBe(result.fields.newRoot);
  }, 60_000);

  it("builds the next result through node 2 on the root that the Pool logs give", async () => {
    const before = await poolRead("currentRoot");
    const reply = await postVerify(ready().urls[1], send(1));
    expect(reply.status).toBe(200);
    const result = resultOf(reply.body);
    expect(result.fields.nonce).toBe(2n);
    expect(result.fields.oldRoot).toBe(before);
    expect(result.signatures).toHaveLength(3);
    await landOnStub(result);
    await waitUntilLanded(result.fields.proofHash);
  }, 60_000);

  it("gives the landed result again for the same proof on node 3", async () => {
    const first = await postVerify(ready().urls[0], send(0));
    const again = await postVerify(ready().urls[2], send(0));
    expect(again.status).toBe(200);
    expect(resultOf(again.body)).toEqual(resultOf(first.body));
  }, 60_000);

  it("refuses a nullifier that the Pool has spent", async () => {
    const spentInput = send(0);
    const reply = await postVerify(ready().urls[0], {
      ...send(2),
      statement: { ...send(2).statement, nullifiers: spentInput.statement.nullifiers },
    });
    expect([reply.status, reply.body]).toMatchObject([409, { error: "NullifierSpent" }]);
  }, 60_000);

  it("signs a private send of a token that takes no new shields", async () => {
    const { anvil, account, settings } = ready();
    await sendTx(
      anvil.rpcUrl,
      await clients(anvil.rpcUrl).wallet.writeContract({
        account,
        chain: foundry,
        address: settings,
        abi: SETTINGS_ABI,
        functionName: "change",
        args: [{ shieldsPaused: true, asset: 0, ...SEND_LIMITS }],
      }),
    );
    const reply = await postVerify(ready().urls[0], send(2));
    expect(reply.status).toBe(200);
    expect(resultOf(reply.body).signatures).toHaveLength(3);
  }, 60_000);
});
