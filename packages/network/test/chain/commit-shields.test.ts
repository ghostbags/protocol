import { readFileSync } from "node:fs";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { parseShieldNoteVectors, screeningDigest } from "@ghostbags/crypto";
import type { ShieldNoteVector } from "@ghostbags/crypto";
import { commitmentFromHidden, hiddenOwner, merkleRoot } from "@orbinum/crypto";
import type { Address, Hex } from "viem";
import {
  BaseError,
  ContractFunctionRevertedError,
  createPublicClient,
  createTestClient,
  createWalletClient,
  decodeAbiParameters,
  decodeFunctionData,
  hexToBytes,
  http,
  keccak256,
  parseAbi,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { foundry } from "viem/chains";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import { encodeVerifyInput } from "xlayer-pqc/ml-dsa";
import {
  batchSigner,
  chainSender,
  loadCryptoLibrary,
  loadRelayerConfig,
  POOL_RESULT_ABI,
  POOL_VIEW_EVENTS,
  poolCall,
  runRelayer,
  screenerKeyFromSeed,
  screeningPoolReader,
  startIndexer,
  startPoolVerifier,
} from "../../src/index.ts";
import type {
  ReceiveOutcome,
  RunningIndexer,
  RunningPoolVerifier,
  RunningRelayer,
  SendResult,
} from "../../src/index.ts";
import { TEST_NODES, verifierEnv } from "../committee-keys.ts";
import type { Anvil } from "./anvil.ts";
import { anvilPort, startAnvil } from "./anvil.ts";
import { deployCommitteeVerifier, ML_DSA_65_PRECOMPILE, stubAcceptSlot } from "./contracts.ts";
import type { ScreeningChain } from "./screening-pool.ts";
import { deployScreeningPool, shieldFrom } from "./screening-pool.ts";

const ACCEPTED: Hex = `0x${"00".repeat(31)}01`;
const RELAYER_KEY: Hex = "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a";
const RELAYER_ADDRESS = privateKeyToAccount(RELAYER_KEY).address;
const SCREENER_KEY = screenerKeyFromSeed(new Uint8Array(32).fill(0x21));
const SCRATCH = join(import.meta.dirname, "..", "..", ".vitest", "commit-shields");
const VECTORS = new URL("../../../../vectors/", import.meta.url);
const WAIT_STEP_MS = 50;
const WAIT_LIMIT_MS = 30_000;

const POOL_ABI = parseAbi([
  "function noteCount() view returns (uint256)",
  "function currentRoot() view returns (bytes)",
  "function nonce() view returns (uint256)",
  "function approve(uint256[] batch, bytes signature)",
  "error WrongNonce(uint256 nonce, uint256 expected)",
]);

type Setup = {
  readonly anvil: Anvil;
  readonly chain: ScreeningChain;
  readonly owner: Address;
  readonly depositor: Address;
  readonly deployBlock: bigint;
};

type Services = {
  readonly nodes: ReadonlyArray<RunningPoolVerifier>;
  readonly relayer: RunningRelayer;
  readonly indexer: RunningIndexer;
  readonly outcomes: () => ReadonlyArray<ReceiveOutcome>;
};

const state: { setup?: Setup; services?: Services; folder?: string } = {};

const ready = (): Setup => state.setup ?? expect.fail("The local chain did not start.");
const running = (): Services => state.services ?? expect.fail("The services did not start.");

const clients = (rpcUrl: string) => ({
  public: createPublicClient({ chain: foundry, transport: http(rpcUrl) }),
  test: createTestClient({ chain: foundry, mode: "anvil", transport: http(rpcUrl) }),
  wallet: createWalletClient({ chain: foundry, transport: http(rpcUrl) }),
});

const notes = (): ReadonlyArray<ShieldNoteVector> =>
  parseShieldNoteVectors(readFileSync(new URL("shield-notes.json", VECTORS), "utf8")).match({
    ok: (vectors) => vectors,
    err: (error) => expect.fail(error.message),
  });

const noteAt = (index: number): ShieldNoteVector =>
  notes()[index] ?? expect.fail(`No shield note vector ${index}`);

const acceptOnStub = async (publicKey: Hex, signature: Hex, message: Hex): Promise<void> => {
  const input = encodeVerifyInput(
    hexToBytes(publicKey),
    hexToBytes(signature),
    hexToBytes(message),
  );
  await clients(ready().anvil.rpcUrl).test.setStorageAt({
    address: ML_DSA_65_PRECOMPILE,
    index: stubAcceptSlot(input),
    value: ACCEPTED,
  });
};

const throughStub =
  (send: SendResult): SendResult =>
  async (result) => {
    for (const signed of result.signatures) {
      await acceptOnStub(signed.publicKey, signed.signature, result.digest);
    }
    return send(result);
  };

const approve = async (shieldIds: ReadonlyArray<bigint>): Promise<void> => {
  const { anvil, chain, owner } = ready();
  const batch = { chainId: 31_337n, pool: chain.pool, decision: "approve", shieldIds } as const;
  const signature = batchSigner({ key: SCREENER_KEY, chainId: batch.chainId, pool: chain.pool })(
    batch,
  ).unwrap();
  const [publicKey, mlDsaSignature] = decodeAbiParameters(
    [{ type: "bytes" }, { type: "bytes" }],
    signature,
  );
  await acceptOnStub(publicKey, mlDsaSignature, screeningDigest(batch).unwrap());
  const { public: reader, wallet } = clients(anvil.rpcUrl);
  const hash = await wallet.writeContract({
    account: owner,
    chain: foundry,
    address: chain.pool,
    abi: POOL_ABI,
    functionName: "approve",
    args: [shieldIds, signature],
  });
  expect((await reader.waitForTransactionReceipt({ hash })).status).toBe("success");
};

const readPool = <Name extends "noteCount" | "currentRoot" | "nonce">(functionName: Name) =>
  clients(ready().anvil.rpcUrl).public.readContract({
    address: ready().chain.pool,
    abi: POOL_ABI,
    functionName,
  });

const eventually = async (check: () => Promise<boolean>, what: string): Promise<void> => {
  for (let waited = 0; waited < WAIT_LIMIT_MS; waited += WAIT_STEP_MS) {
    if (await check()) {
      return;
    }
    await sleep(WAIT_STEP_MS);
  }
  expect.fail(`Timed out: ${what}`);
};

type NotesPage = {
  readonly noteCount: number;
  readonly root: Hex;
  readonly notes: ReadonlyArray<{ readonly commitment: Hex; readonly memo: Hex }>;
};

const isNotesPage = (value: unknown): value is NotesPage =>
  typeof value === "object" &&
  value !== null &&
  "noteCount" in value &&
  typeof value.noteCount === "number" &&
  "root" in value &&
  typeof value.root === "string" &&
  "notes" in value &&
  Array.isArray(value.notes);

const indexerGet = async <Body>(
  path: string,
  isBody: (value: unknown) => value is Body,
): Promise<Body | undefined> => {
  const response = await fetch(`http://127.0.0.1:${running().indexer.port}${path}`);
  const body: unknown = response.status === 200 ? await response.json() : undefined;
  return isBody(body) ? body : undefined;
};

const indexerNotes = (): Promise<NotesPage | undefined> => indexerGet("/notes?from=0", isNotesPage);

const indexerHasRoot = async (root: Hex): Promise<boolean> =>
  (await indexerNotes())?.root.toLowerCase() === root.toLowerCase();

type PathBody = {
  readonly commitment: Hex;
  readonly path: ReadonlyArray<{ readonly sibling: Hex; readonly right: boolean }>;
};

const isPathBody = (value: unknown): value is PathBody =>
  typeof value === "object" &&
  value !== null &&
  "commitment" in value &&
  typeof value.commitment === "string" &&
  "path" in value &&
  Array.isArray(value.path);

const recomputeFromPublicLogs = async (): Promise<{
  readonly commitments: ReadonlyArray<string>;
  readonly root: string;
}> => {
  const logs = await clients(ready().anvil.rpcUrl).public.getLogs({
    address: ready().chain.pool,
    events: POOL_VIEW_EVENTS,
    fromBlock: ready().deployBlock,
    strict: true,
  });
  const queued = new Map<bigint, string>();
  const leaves: Array<string> = [];
  for (const log of logs) {
    if (log.eventName === "ShieldQueued") {
      queued.set(
        log.args.shieldId,
        commitmentFromHidden(
          log.args.quote.netAmount.toString(),
          log.args.quote.asset,
          log.args.hiddenOwner.slice(2),
        ),
      );
    }
    if (log.eventName === "ShieldCommitted") {
      leaves.push(
        queued.get(log.args.shieldId) ?? expect.fail("A committed shield was not queued."),
      );
    }
  }
  const empty = Array.from({ length: 20 }).reduce<ReadonlyArray<string>>(
    (subtrees) => [...subtrees, hiddenOwner(subtrees.at(-1) ?? "", subtrees.at(-1) ?? "")],
    ["00".repeat(48)],
  );
  const top = Array.from({ length: 20 }).reduce<ReadonlyArray<string>>(
    (level, _, height) =>
      Array.from({ length: Math.ceil(level.length / 2) }, (_unused, at) =>
        hiddenOwner(level[2 * at] ?? "", level[2 * at + 1] ?? empty[height] ?? ""),
      ),
    leaves,
  );
  return { commitments: leaves, root: top[0] ?? empty[20] ?? "" };
};

const startNodes = async (): Promise<ReadonlyArray<RunningPoolVerifier>> => {
  await mkdir(SCRATCH, { recursive: true });
  const folder = await mkdtemp(join(SCRATCH, "run-"));
  state.folder = folder;
  const { anvil, chain, deployBlock } = ready();
  const start = async (index: number, urls: string): Promise<RunningPoolVerifier> => {
    const node = TEST_NODES[index] ?? expect.fail(`No test node ${index + 1}`);
    const started = await startPoolVerifier(
      verifierEnv(node, {
        VERIFIER_NODE_URLS: urls,
        VERIFIER_NONCE_FILE: join(folder, `nonce-${node.nodeId}.json`),
        RPC_URL: anvil.rpcUrl,
        VERIFIER_POOL_ADDRESS: chain.pool,
        VERIFIER_POOL_FROM_BLOCK: deployBlock.toString(),
        VERIFIER_POLL_MS: "100",
        VERIFIER_LAND_TIMEOUT_MS: "10000",
      }),
      { onCommit: () => undefined, onReadError: () => undefined },
    );
    return started.isOk() ? started.value : expect.fail(started.error.message);
  };
  const unused = "http://127.0.0.1:9,http://127.0.0.1:9,http://127.0.0.1:9";
  const second = await start(1, unused);
  const third = await start(2, unused);
  const leader = await start(
    0,
    [
      "http://127.0.0.1:9",
      `http://127.0.0.1:${second.port}`,
      `http://127.0.0.1:${third.port}`,
    ].join(","),
  );
  return [leader, second, third];
};

const startRelayer = async (
  feeds: readonly [string, string],
  onOutcome: (outcome: ReceiveOutcome) => void,
): Promise<RunningRelayer> => {
  const config = loadRelayerConfig({
    RELAYER_KEY,
    RELAYER_FEED_URLS: feeds.join(","),
    RELAYER_POOL_ADDRESS: ready().chain.pool,
    RELAYER_RETRY_MS: "50",
    RPC_URL: ready().anvil.rpcUrl,
    PORT: "0",
  });
  const relayerConfig = config.isOk() ? config.value : expect.fail(config.error.message);
  const send = chainSender({
    rpcUrl: relayerConfig.rpcUrl,
    account: relayerConfig.account,
    call: poolCall,
  });
  const relayer = await runRelayer(relayerConfig, throughStub(send), onOutcome);
  return relayer.isOk() ? relayer.value : expect.fail(relayer.error.message);
};

const startNotesIndexer = async (): Promise<RunningIndexer> => {
  const { anvil, chain, deployBlock } = ready();
  const started = await startIndexer({
    RPC_URL: anvil.rpcUrl,
    PORT: "0",
    INDEXER_DIRECTORY_ADDRESS: chain.pool,
    INDEXER_DIRECTORY_FROM_BLOCK: deployBlock.toString(),
    INDEXER_POOL_ADDRESS: chain.pool,
    INDEXER_POOL_FROM_BLOCK: deployBlock.toString(),
    INDEXER_POLL_MS: "50",
  });
  return started.isOk() ? started.value : expect.fail(started.error.message);
};

const deploy = async (anvil: Anvil): Promise<Setup> => {
  const { public: reader, test, wallet } = clients(anvil.rpcUrl);
  const [owner, depositor] = await wallet.getAddresses();
  if (owner === undefined || depositor === undefined) {
    return expect.fail("anvil has fewer than 2 accounts");
  }
  await test.setBalance({ address: RELAYER_ADDRESS, value: 10n ** 20n });
  const [first, second, third] = TEST_NODES.map((node) => keccak256(node.publicKey));
  const verifier = await deployCommitteeVerifier(anvil.rpcUrl, [
    first ?? "0x",
    second ?? "0x",
    third ?? "0x",
  ]);
  const verifierAddress = verifier.isOk() ? verifier.value : expect.fail(verifier.error);
  const deployBlock = await reader.getBlockNumber();
  const chain = await deployScreeningPool(
    anvil.rpcUrl,
    owner,
    keccak256(SCREENER_KEY.publicKey),
    verifierAddress,
  );
  return {
    anvil,
    chain: chain.isOk() ? chain.value : expect.fail(chain.error),
    owner,
    depositor,
    deployBlock,
  };
};

beforeAll(async () => {
  (await loadCryptoLibrary()).unwrap();
  const port = anvilPort();
  if (port === undefined) {
    return expect.fail("Set ANVIL_PORT to a free port for the local chain.");
  }
  const anvil = await startAnvil(port);
  if (anvil.isErr()) {
    return expect.fail(anvil.error);
  }
  state.setup = await deploy(anvil.value);
  const nodes = await startNodes();
  const outcomes: Array<ReceiveOutcome> = [];
  const [leader, second] = nodes;
  const relayer = await startRelayer(
    [`http://127.0.0.1:${leader?.port ?? 0}`, `http://127.0.0.1:${second?.port ?? 0}`],
    (outcome) => {
      outcomes.push(outcome);
    },
  );
  state.services = { nodes, relayer, indexer: await startNotesIndexer(), outcomes: () => outcomes };
  return undefined;
}, 60_000);

afterAll(async () => {
  const services = state.services;
  if (services !== undefined) {
    await services.relayer.close();
    await services.indexer.close();
    await Promise.all(services.nodes.map((node) => node.close()));
  }
  if (state.folder !== undefined) {
    await rm(state.folder, { recursive: true, force: true });
  }
  await state.setup?.anvil.stop();
}, 30_000);

const sentResults = (): ReadonlyArray<Hex> =>
  running()
    .outcomes()
    .flatMap((outcome) => (outcome.status === "sent" ? [outcome.txHash] : []));

describe("approved shields become notes on a local chain", () => {
  it("commits approved shields through the Committee and the relayer, and the indexer serves the notes", async () => {
    const { anvil, chain, owner, depositor } = ready();
    await shieldFrom(anvil.rpcUrl, chain, owner, depositor, noteAt(0));
    await shieldFrom(anvil.rpcUrl, chain, owner, depositor, noteAt(1));
    await approve([1n, 2n]);

    await eventually(async () => (await readPool("noteCount")) === 2n, "2 notes on the chain");

    const root = await readPool("currentRoot");
    await eventually(() => indexerHasRoot(root), "the indexer root is the chain root");
    expect(await readPool("nonce")).toBe(1n);
    const [txHash] = sentResults();
    const receipt = await clients(anvil.rpcUrl).public.getTransactionReceipt({
      hash: txHash ?? expect.fail("The relayer sent no result."),
    });
    expect(receipt.from.toLowerCase()).toBe(RELAYER_ADDRESS.toLowerCase());
    expect(receipt.to?.toLowerCase()).toBe(chain.pool.toLowerCase());
    const reader = screeningPoolReader(anvil.rpcUrl, chain.pool);
    expect((await reader.shield(1n)).unwrap().state).toBe("committed");
    expect((await reader.shield(2n)).unwrap().state).toBe("committed");
  });

  it("lets anyone recompute each commitment and the root from the public logs", async () => {
    const recomputed = await recomputeFromPublicLogs();
    const page = (await indexerNotes()) ?? expect.fail("The indexer has no notes.");

    expect(page.notes.map((note) => note.commitment.slice(2))).toEqual(recomputed.commitments);
    expect(page.notes.map((note) => note.memo)).toEqual([noteAt(0).memo, noteAt(1).memo]);
    expect((await readPool("currentRoot")).slice(2)).toBe(recomputed.root);
    const body =
      (await indexerGet("/path/1", isPathBody)) ??
      expect.fail("The indexer has no path for leaf 1.");
    const steps = body.path.map((step) => ({ sibling: step.sibling.slice(2), right: step.right }));
    expect(merkleRoot(body.commitment.slice(2), JSON.stringify(steps))).toBe(recomputed.root);
  });

  it("commits a later approval after the first notes, with the next nonce", async () => {
    const { anvil, chain, owner, depositor } = ready();
    await shieldFrom(anvil.rpcUrl, chain, owner, depositor, noteAt(0));
    await approve([3n]);

    await eventually(async () => (await readPool("noteCount")) === 3n, "3 notes on the chain");

    const root = await readPool("currentRoot");
    await eventually(() => indexerHasRoot(root), "the indexer root is the chain root");
    expect(await readPool("nonce")).toBe(2n);
    expect((await recomputeFromPublicLogs()).root).toBe(root.slice(2));
    expect(sentResults()).toHaveLength(2);
  });

  it("reverts a late copy of a landed result on the nonce check", async () => {
    const { anvil, chain, owner } = ready();
    const [firstTx] = sentResults();
    const sent = await clients(anvil.rpcUrl).public.getTransaction({
      hash: firstTx ?? expect.fail("The relayer sent no result."),
    });
    const { args } = decodeFunctionData({ abi: POOL_RESULT_ABI, data: sent.input });

    const copy = await clients(anvil.rpcUrl)
      .public.simulateContract({
        account: owner,
        address: chain.pool,
        abi: [...POOL_RESULT_ABI, ...POOL_ABI],
        functionName: "commitShields",
        args,
      })
      .then(
        () => "accepted",
        (error: unknown) =>
          error instanceof BaseError
            ? (error.walk((inner) => inner instanceof ContractFunctionRevertedError) ?? error)
            : error,
      );

    expect(copy instanceof ContractFunctionRevertedError && copy.data?.errorName).toBe(
      "WrongNonce",
    );
  });
});
