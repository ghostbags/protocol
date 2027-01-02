import { readFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { parseNoteTreeVectors } from "@ghostbags/crypto";
import type { NoteTreeVector } from "@ghostbags/crypto";
import { merkleRoot } from "@orbinum/crypto";
import type { Address, Hex } from "viem";
import { createPublicClient, createTestClient, createWalletClient, http, parseAbi } from "viem";
import { foundry } from "viem/chains";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import type { RunningIndexer, WireNotePath, WireNotesPage } from "../../src/index.ts";
import { startIndexer } from "../../src/index.ts";
import type { Anvil } from "./anvil.ts";
import { anvilPort, startAnvil } from "./anvil.ts";
import { readArtifact } from "./contracts.ts";

const EMITTER_ABI = parseAbi([
  "constructor(bytes firstRoot)",
  "function commitNotes(bytes[] commitments, bytes[] memos, bytes newRoot)",
  "function currentRoot() view returns (bytes)",
  "function noteCount() view returns (uint256)",
]);

const vectors = parseNoteTreeVectors(
  readFileSync(new URL("../../../../vectors/note-trees.json", import.meta.url), "utf8"),
).match({
  ok: (parsed) => parsed,
  err: (error) => expect.fail(error.message),
});

const treeWith = (size: number): NoteTreeVector =>
  vectors.find((vector) => vector.leaves.length === size) ??
  expect.fail(`no note tree vector with ${size} leaves`);

const FIVE = treeWith(5);

const leaf = (index: number): Hex => FIVE.leaves[index] ?? expect.fail(`no leaf ${index}`);

const memoOf = (index: number): Hex => `0x11${index.toString(16).padStart(2, "0").repeat(100)}`;

type Commit = { readonly first: number; readonly count: number; readonly newRoot: Hex };

const COMMITS: ReadonlyArray<Commit> = [
  { first: 0, count: 1, newRoot: treeWith(1).root },
  { first: 1, count: 1, newRoot: treeWith(2).root },
  { first: 2, count: 1, newRoot: treeWith(3).root },
  { first: 3, count: 2, newRoot: FIVE.root },
];

type Setup = {
  readonly anvil: Anvil;
  readonly account: Address;
  readonly pool: Address;
  readonly deployBlock: bigint;
};

let setup: Setup | undefined;
const indexers: Array<RunningIndexer> = [];

const ready = (): Setup => setup ?? expect.fail("The local chain did not start.");

const clients = (rpcUrl: string) => ({
  public: createPublicClient({ chain: foundry, transport: http(rpcUrl) }),
  wallet: createWalletClient({ chain: foundry, transport: http(rpcUrl) }),
});

const deployEmitter = async (anvil: Anvil): Promise<Setup> => {
  const artifact = await readArtifact("NoteTreeEmitter.sol", "NoteTreeEmitter");
  if (artifact.isErr()) {
    return expect.fail(artifact.error);
  }
  const { public: reader, wallet } = clients(anvil.rpcUrl);
  const [account] = await wallet.getAddresses();
  if (account === undefined) {
    return expect.fail("anvil has no unlocked account.");
  }
  const hash = await wallet.deployContract({
    account,
    abi: EMITTER_ABI,
    bytecode: artifact.value.bytecode.object,
    args: [treeWith(0).root],
  });
  const receipt = await reader.waitForTransactionReceipt({ hash });
  return receipt.contractAddress === null || receipt.contractAddress === undefined
    ? expect.fail("NoteTreeEmitter was not deployed.")
    : { anvil, account, pool: receipt.contractAddress, deployBlock: receipt.blockNumber };
};

const commit = async ({ first, count, newRoot }: Commit): Promise<bigint> => {
  const { anvil, account, pool } = ready();
  const { public: reader, wallet } = clients(anvil.rpcUrl);
  const leaves = Array.from({ length: count }, (_, at) => first + at);
  const hash = await wallet.writeContract({
    account,
    chain: foundry,
    address: pool,
    abi: EMITTER_ABI,
    functionName: "commitNotes",
    args: [leaves.map(leaf), leaves.map(memoOf), newRoot],
  });
  const receipt = await reader.waitForTransactionReceipt({ hash });
  expect(receipt.status).toBe("success");
  return receipt.blockNumber;
};

const onChainRoot = (): Promise<Hex> =>
  clients(ready().anvil.rpcUrl).public.readContract({
    address: ready().pool,
    abi: EMITTER_ABI,
    functionName: "currentRoot",
  });

const startNotesIndexer = async (
  overrides: Readonly<Record<string, string>> = {},
): Promise<RunningIndexer> => {
  const { anvil, pool, deployBlock } = ready();
  const started = await startIndexer({
    RPC_URL: anvil.rpcUrl,
    PORT: "0",
    INDEXER_DIRECTORY_ADDRESS: pool,
    INDEXER_DIRECTORY_FROM_BLOCK: deployBlock.toString(),
    INDEXER_POOL_ADDRESS: pool,
    INDEXER_POOL_FROM_BLOCK: deployBlock.toString(),
    INDEXER_LOG_RANGE: "2",
    INDEXER_POLL_MS: "20",
    ...overrides,
  });
  const indexer = started.isOk() ? started.value : expect.fail(started.error.message);
  indexers.push(indexer);
  return indexer;
};

const waitForPoolBlock = async (indexer: RunningIndexer, block: bigint): Promise<void> => {
  for (let attempt = 0; attempt < 200; attempt++) {
    const last = indexer.poolBlock();
    if (last !== undefined && last >= block) {
      return;
    }
    await sleep(25);
  }
  expect.fail(`The indexer did not read block ${block} of the Pool.`);
};

const getOk = async (indexer: RunningIndexer, path: string): Promise<Response> => {
  const response = await fetch(`http://127.0.0.1:${indexer.port}${path}`);
  expect(response.status).toBe(200);
  return response;
};

const isNotesPage = (value: unknown): value is WireNotesPage =>
  typeof value === "object" && value !== null && "notes" in value && Array.isArray(value.notes);

const isNotePath = (value: unknown): value is WireNotePath =>
  typeof value === "object" && value !== null && "path" in value && Array.isArray(value.path);

const notesOf = async (indexer: RunningIndexer, from = 0): Promise<WireNotesPage> => {
  const body: unknown = await (await getOk(indexer, `/notes?from=${from}`)).json();
  return isNotesPage(body) ? body : expect.fail(`not a notes page: ${JSON.stringify(body)}`);
};

const pathOf = async (indexer: RunningIndexer, leafIndex: number): Promise<WireNotePath> => {
  const body: unknown = await (await getOk(indexer, `/path/${leafIndex}`)).json();
  return isNotePath(body) ? body : expect.fail(`not a note path: ${JSON.stringify(body)}`);
};

const bare = (value: Hex): string => value.slice(2);

const libraryRoot = (path: WireNotePath): Hex =>
  `0x${merkleRoot(
    bare(path.commitment),
    JSON.stringify(path.path.map((step) => ({ sibling: bare(step.sibling), right: step.right }))),
  )}`;

beforeAll(async () => {
  const port = anvilPort();
  if (port === undefined) {
    return expect.fail("Set ANVIL_PORT to a free port for the local chain.");
  }
  const anvil = await startAnvil(port);
  if (anvil.isErr()) {
    return expect.fail(anvil.error);
  }
  setup = await deployEmitter(anvil.value);
  return undefined;
}, 30_000);

afterAll(async () => {
  await Promise.all(indexers.splice(0).map((indexer) => indexer.close()));
  await setup?.anvil.stop();
});

describe("the note indexer on a local chain", () => {
  it("has the on-chain root after each event, and each path folds to it in the library", async () => {
    const indexer = await startNotesIndexer();

    expect((await notesOf(indexer)).root).toBe(await onChainRoot());
    for (const step of COMMITS) {
      await waitForPoolBlock(indexer, await commit(step));
      const root = await onChainRoot();
      const page = await notesOf(indexer);

      expect(root).toBe(step.newRoot);
      expect(page.root).toBe(root);
      expect(page.noteCount).toBe(step.first + step.count);
      for (let leafIndex = 0; leafIndex < page.noteCount; leafIndex++) {
        const path = await pathOf(indexer, leafIndex);
        expect(path.root).toBe(root);
        expect(libraryRoot(path)).toBe(root);
      }
    }
  });

  it("serves each commitment with its memo, and a restarted indexer reads them again", async () => {
    const indexer = await startNotesIndexer();
    const { public: reader } = clients(ready().anvil.rpcUrl);
    await waitForPoolBlock(indexer, await reader.getBlockNumber());

    const page = await notesOf(indexer, 2);

    expect(page.root).toBe(FIVE.root);
    expect(page.notes.map((note) => [note.leafIndex, note.commitment, note.memo])).toStrictEqual(
      [2, 3, 4].map((leafIndex) => [leafIndex, leaf(leafIndex), memoOf(leafIndex)]),
    );
  });

  it("reads a block only after it has the confirmations from INDEXER_CONFIRMATIONS", async () => {
    const { anvil } = ready();
    const { public: reader } = clients(anvil.rpcUrl);
    const indexer = await startNotesIndexer({ INDEXER_CONFIRMATIONS: "3" });
    const head = await reader.getBlockNumber();
    await waitForPoolBlock(indexer, head - 3n);
    await sleep(200);

    const countThen = await reader.readContract({
      address: ready().pool,
      abi: EMITTER_ABI,
      functionName: "noteCount",
      blockNumber: head - 3n,
    });

    expect(indexer.poolBlock()).toBe(head - 3n);
    expect(countThen).toBeLessThan(5n);
    expect(BigInt((await notesOf(indexer)).noteCount)).toBe(countThen);

    await createTestClient({ chain: foundry, mode: "anvil", transport: http(anvil.rpcUrl) }).mine({
      blocks: 3,
    });
    await waitForPoolBlock(indexer, head);

    expect((await notesOf(indexer)).noteCount).toBe(5);
  });
});
