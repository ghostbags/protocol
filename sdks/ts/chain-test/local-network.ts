import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { screeningDigest } from "@ghostbags/crypto";
import {
  batchSigner,
  chainSender,
  loadRelayerConfig,
  poolCall,
  runRelayer,
  screenerKeyFromSeed,
  startIndexer,
  startPoolVerifier,
} from "@ghostbags/network";
import type {
  PendingResult,
  RunningIndexer,
  RunningPoolVerifier,
  RunningRelayer,
  SendResult,
} from "@ghostbags/network";
import {
  concatHex,
  createPublicClient,
  createTestClient,
  createWalletClient,
  decodeAbiParameters,
  encodeAbiParameters,
  http as viemHttp,
  keccak256,
  parseAbi,
} from "viem";
import type { Address, Hex } from "viem";
import { foundry } from "viem/chains";
import { expect } from "vite-plus/test";
import { TEST_NODES, verifierEnv } from "../../../packages/network/test/committee-keys.ts";
import { stopped } from "../../../packages/network/test/committee-nodes.ts";
import type { ScreeningChain } from "../../../packages/network/test/chain/screening-pool.ts";

export const ML_DSA_65 = "0x786c617965720000000000000000000000000100";
export const RELAYER_KEY: Hex =
  "0x92db14e403b83dfe3df233f83dfa3a0d7096f21ca9b0d6d6b8d88b2b4ec1564e";
export const SCREENER_KEY = screenerKeyFromSeed(new Uint8Array(32).fill(0x28));

const LAND_TIMEOUT_MS = 4000;
const WAIT_STEP_MS = 100;
const WAIT_LIMIT_MS = 30_000;

const APPROVE_ABI = parseAbi(["function approve(uint256[] batch, bytes signature)"]);

const localClients = (rpc: string) => ({
  reader: createPublicClient({ chain: foundry, transport: viemHttp(rpc) }),
  tester: createTestClient({ chain: foundry, mode: "anvil", transport: viemHttp(rpc) }),
  wallet: createWalletClient({ chain: foundry, transport: viemHttp(rpc) }),
});

export const acceptOnStub = (
  rpc: string,
  publicKey: Hex,
  signature: Hex,
  message: Hex,
): Promise<void> =>
  localClients(rpc).tester.setStorageAt({
    address: ML_DSA_65,
    index: keccak256(
      encodeAbiParameters(
        [{ type: "bytes32" }, { type: "uint256" }],
        [keccak256(concatHex([publicKey, signature, message])), 0n],
      ),
    ),
    value: `0x${"1".padStart(64, "0")}`,
  });

const throughStub =
  (rpc: string, acceptSignatures: () => boolean) =>
  (send: SendResult): SendResult =>
  async (result: PendingResult) => {
    if (acceptSignatures()) {
      for (const signed of result.signatures) {
        await acceptOnStub(rpc, signed.publicKey, signed.signature, result.digest);
      }
    }
    return send(result);
  };

export const eventually = async (check: () => Promise<boolean>, what: string): Promise<void> => {
  for (let waited = 0; waited < WAIT_LIMIT_MS; waited += WAIT_STEP_MS) {
    if (await check()) {
      return;
    }
    await sleep(WAIT_STEP_MS);
  }
  expect.fail(`Timed out: ${what}`);
};

export const approveShields = async (
  rpc: string,
  chain: ScreeningChain,
  owner: Address,
  shieldIds: ReadonlyArray<bigint>,
) => {
  const { reader, wallet } = localClients(rpc);
  const batch = { chainId: 31_337n, pool: chain.pool, decision: "approve", shieldIds } as const;
  const signature = batchSigner({ key: SCREENER_KEY, chainId: batch.chainId, pool: chain.pool })(
    batch,
  ).unwrap();
  const [publicKey, mlDsaSignature] = decodeAbiParameters(
    [{ type: "bytes" }, { type: "bytes" }],
    signature,
  );
  await acceptOnStub(rpc, publicKey, mlDsaSignature, screeningDigest(batch).unwrap());
  const hash = await wallet.writeContract({
    account: owner,
    chain: foundry,
    address: chain.pool,
    abi: APPROVE_ABI,
    functionName: "approve",
    args: [shieldIds, signature],
  });
  expect((await reader.waitForTransactionReceipt({ hash })).status).toBe("success");
};

export const startNodes = async (
  rpc: string,
  chain: ScreeningChain,
  deployBlock: bigint,
  folder: string,
) => {
  const urls = [await stopped(), await stopped(), await stopped()] as const;
  const start = async (index: 0 | 1 | 2): Promise<RunningPoolVerifier> => {
    const node = TEST_NODES[index];
    const started = await startPoolVerifier(
      verifierEnv(node, {
        VERIFIER_NODE_URLS: urls.join(","),
        VERIFIER_NONCE_FILE: join(folder, `nonce-${node.nodeId}.json`),
        VERIFIER_COSIGN_TIMEOUT_MS: "20000",
        RPC_URL: rpc,
        PORT: new URL(urls[index]).port,
        VERIFIER_POOL_ADDRESS: chain.pool,
        VERIFIER_POOL_FROM_BLOCK: deployBlock.toString(),
        VERIFIER_POLL_MS: "100",
        VERIFIER_LAND_TIMEOUT_MS: String(LAND_TIMEOUT_MS),
      }),
      { onCommit: () => undefined, onReadError: () => undefined },
    );
    return started.isOk() ? started.value : expect.fail(started.error.message);
  };
  const second = await start(1);
  const third = await start(2);
  const leader = await start(0);
  return { nodes: [leader, second, third] as const, urls };
};

export const startRelayer = async (
  rpc: string,
  chain: ScreeningChain,
  feeds: readonly [string, string],
  acceptSignatures: () => boolean,
): Promise<RunningRelayer> => {
  const config = loadRelayerConfig({
    RELAYER_KEY,
    RELAYER_FEED_URLS: feeds.join(","),
    RELAYER_POOL_ADDRESS: chain.pool,
    RELAYER_RETRY_MS: "50",
    RPC_URL: rpc,
    PORT: "0",
  });
  const relayerConfig = config.isOk() ? config.value : expect.fail(config.error.message);
  const send = chainSender({ rpcUrl: rpc, account: relayerConfig.account, call: poolCall });
  const relayer = await runRelayer(
    relayerConfig,
    throughStub(rpc, acceptSignatures)(send),
    () => undefined,
  );
  return relayer.isOk() ? relayer.value : expect.fail(relayer.error.message);
};

export const startNotesIndexer = async (
  rpc: string,
  chain: ScreeningChain,
  deployBlock: bigint,
): Promise<RunningIndexer> => {
  const started = await startIndexer({
    RPC_URL: rpc,
    PORT: "0",
    INDEXER_DIRECTORY_ADDRESS: chain.pool,
    INDEXER_DIRECTORY_FROM_BLOCK: deployBlock.toString(),
    INDEXER_POOL_ADDRESS: chain.pool,
    INDEXER_POOL_FROM_BLOCK: deployBlock.toString(),
    INDEXER_POLL_MS: "50",
  });
  return started.isOk() ? started.value : expect.fail(started.error.message);
};
