import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { noteTree, noteTreeRoot, sealShieldNote } from "@ghostbags/crypto";
import {
  decodeFunctionData,
  encodeAbiParameters,
  encodeEventTopics,
  encodeFunctionResult,
  getAddress,
  keccak256,
  parseAbi,
  parseAbiItem,
  toHex,
} from "viem";
import type { Hex } from "viem";
import { expect } from "vite-plus/test";
import { xLayerTestnet } from "../src/chains/index.ts";
import type { GhostChain } from "../src/chains/index.ts";
import {
  createGhostClient,
  custom,
  fallback,
  http,
  isGhostBagsError,
  loadCrypto,
} from "../src/index.ts";
import type { ReadySendPlan, SendPlan } from "../src/actions/index.ts";
import type { Bag, Fetch, GhostBagsError, GhostClient } from "../src/index.ts";

export const POOL = getAddress("0x00000000000000000000000000000000000000b0");
export const SETTINGS = getAddress("0x00000000000000000000000000000000000000c0");
export const DIRECTORY = getAddress("0x00000000000000000000000000000000000000d0");
export const TOKEN = getAddress("0x00000000000000000000000000000000000000a1");
export const OTHER_TOKEN = getAddress("0x00000000000000000000000000000000000000a2");
export const NETWORK_FEE = 2000n;
export const INDEXER_URL = "https://indexer.example";
export const NODE_URLS = [
  "https://node1.example",
  "https://node2.example",
  "https://node3.example",
] as const;
export const TX_HASH: Hex = `0x${"ab".repeat(32)}`;
export const BLINDING = "07000000".repeat(12);
export const FIRST_BLOCK = 100n;
export const BUNDLE_BLOCK = 105n;

const chainAbi = parseAbi([
  "function isRecentRoot(bytes root) view returns (bool)",
  "function nullifierSpent(bytes nullifier) view returns (bool)",
  "function settings() view returns (address)",
  "function tokens() view returns (address[])",
  "function assetOf(address token) view returns (uint32)",
  "function registeredBlock(bytes32 commitment) view returns (uint256)",
  "function quoteShield(address token, uint256 amount, uint256 appId) view returns ((uint32 asset, uint16 protocolFeeBps, uint16 appFeeBps, uint256 protocolFee, uint256 appFee, uint256 netAmount))",
  "function quoteUnshield(address token, uint256 amount, uint256 appId) view returns ((uint16 protocolFeeBps, uint16 appFeeBps, uint256 protocolFee, uint256 appFee, uint256 netAmount, address protocolFeeRecipient, address appFeeRecipient))",
]);

export const PROTOCOL_FEE_BPS = 10;
export const TREASURY = getAddress("0x00000000000000000000000000000000000fee01");

const unshieldedEvent = parseAbiItem(
  "event Unshielded(bytes32 indexed nullifierHash, address indexed recipient, address indexed token, uint256 amount, uint256 netAmount)",
);

const notesCommitted = parseAbiItem(
  "event NotesCommitted(uint256 indexed firstLeafIndex, bytes[] commitments, bytes[] memos, bytes newRoot)",
);

export type Leaf = { readonly commitment: string; readonly memo: Hex };

export type CommittedLog = {
  readonly firstLeafIndex: number;
  readonly commitments: ReadonlyArray<string>;
  readonly memos: ReadonlyArray<Hex>;
  readonly blockNumber: bigint;
  readonly transactionHash: Hex;
};

export type UnshieldedLog = {
  readonly nullifierHash: Hex;
  readonly recipient: Hex;
  readonly token: Hex;
  readonly amount: bigint;
  readonly netAmount: bigint;
  readonly blockNumber: bigint;
  readonly transactionHash: Hex;
};

export type Unshield = Omit<UnshieldedLog, "nullifierHash" | "blockNumber" | "transactionHash"> & {
  readonly nullifier: Hex;
  readonly change: Leaf | undefined;
};

export type FakePool = {
  readonly shieldMemos: () => ReadonlyArray<Hex>;
  readonly queueShield: (memo: Hex) => bigint;
  readonly shieldMemoReads: () => ReadonlyArray<string>;
  readonly readShieldMemos: (from: string) => void;
  readonly leaves: () => ReadonlyArray<Leaf>;
  readonly isSpent: (nullifier: Hex) => boolean;
  readonly logs: () => ReadonlyArray<CommittedLog>;
  readonly unshields: () => ReadonlyArray<UnshieldedLog>;
  readonly block: () => bigint;
  readonly commit: (leaves: ReadonlyArray<Leaf>, nullifiers: ReadonlyArray<Hex>) => CommittedLog;
  readonly unshield: (unshield: Unshield) => UnshieldedLog;
};

const txOf = (at: bigint): Hex => `0x${at.toString(16).padStart(64, "0")}`;

export const fakePool = (initial: ReadonlyArray<Leaf>): FakePool => {
  const leaves = [...initial];
  const spent = new Set<string>();
  const logs: Array<CommittedLog> = [];
  const shieldMemos: Array<Hex> = [];
  const shieldMemoReads: Array<string> = [];
  const unshields: Array<UnshieldedLog> = [];
  let block = FIRST_BLOCK + 10n;
  return {
    shieldMemos: () => shieldMemos,
    queueShield: (memo) => {
      shieldMemos.push(memo);
      return BigInt(shieldMemos.length);
    },
    shieldMemoReads: () => shieldMemoReads,
    readShieldMemos: (from) => {
      shieldMemoReads.push(from);
    },
    leaves: () => leaves,
    isSpent: (nullifier) => spent.has(nullifier.toLowerCase()),
    logs: () => logs,
    unshields: () => unshields,
    unshield: ({ nullifier, change, ...paid }) => {
      block += 1n;
      spent.add(nullifier.toLowerCase());
      if (change !== undefined) {
        logs.push({
          firstLeafIndex: leaves.length,
          commitments: [change.commitment],
          memos: [change.memo],
          blockNumber: block,
          transactionHash: txOf(block),
        });
        leaves.push(change);
      }
      const log: UnshieldedLog = {
        ...paid,
        nullifierHash: keccak256(nullifier),
        blockNumber: block,
        transactionHash: txOf(block),
      };
      unshields.push(log);
      return log;
    },
    block: () => {
      block += 1n;
      return block;
    },
    commit: (added, nullifiers) => {
      block += 1n;
      const log: CommittedLog = {
        firstLeafIndex: leaves.length,
        commitments: added.map((leaf) => leaf.commitment),
        memos: added.map((leaf) => leaf.memo),
        blockNumber: block,
        transactionHash: `0x${block.toString(16).padStart(64, "0")}`,
      };
      leaves.push(...added);
      nullifiers.forEach((nullifier) => spent.add(nullifier.toLowerCase()));
      logs.push(log);
      return log;
    },
  };
};

export const loadTestCrypto = async (): Promise<void> => {
  const require = createRequire(import.meta.url);
  await loadCrypto({
    wasm: readFileSync(require.resolve("@orbinum/crypto/orbinum_crypto_bg.wasm")),
  });
};

export const shieldLeaf = (owner: Bag, messageNumber: number, value: bigint): Leaf =>
  sealShieldNote({ bag: owner, asset: 1, value, messageNumber, blinding: BLINDING }).match({
    ok: (note) => ({ commitment: note.commitment, memo: note.memo }),
    err: (error) => expect.fail(error.message),
  });

export const rootOf = (leaves: ReadonlyArray<Leaf>): string =>
  noteTree(leaves.map((leaf) => leaf.commitment))
    .andThen(noteTreeRoot)
    .match({ ok: (root) => root, err: (error) => expect.fail(error.message) });

export type RpcCall = { readonly method: string; readonly params?: unknown };

const firstParam = (params: unknown): object | undefined => {
  const first: unknown = Array.isArray(params) ? params.at(0) : undefined;
  return typeof first === "object" && first !== null ? first : undefined;
};

const callData = (params: unknown): Hex => {
  const call = firstParam(params);
  return typeof call === "object" &&
    call !== null &&
    "data" in call &&
    typeof call.data === "string"
    ? `0x${call.data.slice(2)}`
    : expect.fail("eth_call without data");
};

const answerCall = (pool: FakePool, bundles: ReadonlyArray<Bag>, data: Hex): Hex => {
  const call = decodeFunctionData({ abi: chainAbi, data });
  switch (call.functionName) {
    case "isRecentRoot":
      return encodeFunctionResult({
        abi: chainAbi,
        functionName: "isRecentRoot",
        result: call.args[0].slice(2) === rootOf(pool.leaves()),
      });
    case "nullifierSpent":
      return encodeFunctionResult({
        abi: chainAbi,
        functionName: "nullifierSpent",
        result: pool.isSpent(call.args[0]),
      });
    case "settings":
      return encodeFunctionResult({ abi: chainAbi, functionName: "settings", result: SETTINGS });
    case "tokens":
      return encodeFunctionResult({
        abi: chainAbi,
        functionName: "tokens",
        result: [TOKEN, OTHER_TOKEN],
      });
    case "assetOf":
      return encodeFunctionResult({
        abi: chainAbi,
        functionName: "assetOf",
        result: call.args[0] === TOKEN ? 1 : 2,
      });
    case "quoteUnshield": {
      const amount = call.args[1];
      const protocolFee = (amount * BigInt(PROTOCOL_FEE_BPS)) / 10_000n;
      return encodeFunctionResult({
        abi: chainAbi,
        functionName: "quoteUnshield",
        result: {
          protocolFeeBps: PROTOCOL_FEE_BPS,
          appFeeBps: 0,
          protocolFee,
          appFee: 0n,
          netAmount: amount - protocolFee,
          protocolFeeRecipient: TREASURY,
          appFeeRecipient: TREASURY,
        },
      });
    }
    case "registeredBlock":
      return encodeFunctionResult({
        abi: chainAbi,
        functionName: "registeredBlock",
        result: bundles.some((bag) => keccak256(bag.keyBundle) === call.args[0])
          ? BUNDLE_BLOCK
          : 0n,
      });
    case "quoteShield":
      return encodeFunctionResult({
        abi: chainAbi,
        functionName: "quoteShield",
        result: {
          asset: 1,
          protocolFeeBps: 10,
          appFeeBps: 0,
          protocolFee: call.args[1] / 1000n,
          appFee: 0n,
          netAmount: call.args[1] - call.args[1] / 1000n,
        },
      });
    default: {
      const unreachable: never = call;
      return unreachable;
    }
  }
};

const blockOf = (value: unknown): bigint | undefined =>
  typeof value === "string" && value.startsWith("0x") ? BigInt(value) : undefined;

const logFilter = (params: unknown) => {
  const filter = firstParam(params);
  return filter !== undefined
    ? {
        fromBlock: "fromBlock" in filter ? blockOf(filter.fromBlock) : undefined,
        toBlock: "toBlock" in filter ? blockOf(filter.toBlock) : undefined,
        topics: "topics" in filter ? filter.topics : undefined,
      }
    : { fromBlock: undefined, toBlock: undefined, topics: undefined };
};

const NOTES_COMMITTED_TOPIC = encodeEventTopics({ abi: [notesCommitted] })[0];

const UNSHIELDED_TOPIC = encodeEventTopics({ abi: [unshieldedEvent] })[0];

type WireLog = ReturnType<typeof wireLog>;

const wireUnshieldedLog = (log: UnshieldedLog): WireLog => ({
  address: POOL,
  topics: encodeEventTopics({
    abi: [unshieldedEvent],
    args: { nullifierHash: log.nullifierHash, recipient: log.recipient, token: log.token },
  }),
  data: encodeAbiParameters(
    [{ type: "uint256" }, { type: "uint256" }],
    [log.amount, log.netAmount],
  ),
  blockNumber: toHex(log.blockNumber),
  transactionHash: log.transactionHash,
  transactionIndex: "0x0",
  blockHash: `0x${"cd".repeat(32)}`,
  logIndex: "0x0",
  removed: false,
});

type Filter = ReturnType<typeof logFilter>;

const inRange = (filter: Readonly<Filter>, blockNumber: bigint): boolean =>
  (filter.fromBlock === undefined || blockNumber >= filter.fromBlock) &&
  (filter.toBlock === undefined || blockNumber <= filter.toBlock);

const wireLog = (log: CommittedLog) => ({
  address: POOL,
  topics: encodeEventTopics({
    abi: [notesCommitted],
    args: { firstLeafIndex: BigInt(log.firstLeafIndex) },
  }),
  data: encodeAbiParameters(
    [{ type: "bytes[]" }, { type: "bytes[]" }, { type: "bytes" }],
    [log.commitments.map((commitment): Hex => `0x${commitment}`), [...log.memos], "0x01"],
  ),
  blockNumber: toHex(log.blockNumber),
  transactionHash: log.transactionHash,
  transactionIndex: "0x0",
  blockHash: `0x${"cd".repeat(32)}`,
  logIndex: "0x0",
  removed: false,
});

const answerLogs = (pool: FakePool, params: unknown): ReadonlyArray<WireLog> => {
  const filter = logFilter(params);
  const topics: ReadonlyArray<unknown> = Array.isArray(filter.topics) ? filter.topics : [];
  if (topics[0] === UNSHIELDED_TOPIC) {
    return pool
      .unshields()
      .filter(
        (log) =>
          inRange(filter, log.blockNumber) &&
          (topics[1] === undefined || topics[1] === null || topics[1] === log.nullifierHash),
      )
      .map(wireUnshieldedLog);
  }
  if (topics[0] !== NOTES_COMMITTED_TOPIC) {
    return [];
  }
  return pool
    .logs()
    .filter((log) => inRange(filter, log.blockNumber))
    .map(wireLog);
};

export type RpcFailure = (call: RpcCall) => boolean;

const noFailure: RpcFailure = () => false;

export const rpcOf = (
  pool: FakePool,
  bundles: ReadonlyArray<Bag> = [],
  fails: RpcFailure = noFailure,
) => {
  const calls: Array<string> = [];
  const request = ({ method, params }: RpcCall): Promise<Hex | ReadonlyArray<WireLog>> => {
    calls.push(method);
    if (fails({ method, params })) {
      return Promise.reject(new Error("block is out of range"));
    }
    switch (method) {
      case "eth_call":
        return Promise.resolve(answerCall(pool, bundles, callData(params)));
      case "eth_blockNumber":
        return Promise.resolve(toHex(pool.block()));
      case "eth_getLogs":
        return Promise.resolve(answerLogs(pool, params));
      case "eth_chainId":
        return Promise.resolve(toHex(xLayerTestnet.id));
      default:
        return Promise.reject(new Error(`unexpected ${method}`));
    }
  };
  return { calls, transport: custom({ request }) };
};

const wireNote = (leaf: Leaf, leafIndex: number) => ({
  leafIndex,
  commitment: `0x${leaf.commitment}`,
  memo: leaf.memo,
  blockNumber: String(FIRST_BLOCK + BigInt(leafIndex)),
  transactionHash: TX_HASH,
});

const BUNDLE_PATH = "/bundle/";
const SHIELD_MEMOS_PATH = "/shield-memos";

const shieldMemosReply = (pool: FakePool, from: string): Response => {
  pool.readShieldMemos(from);
  const first = Number(from);
  const memos = pool.shieldMemos();
  return Response.json({
    from,
    shieldCount: String(memos.length),
    next: null,
    memos: memos.slice(Math.max(first - 1, 0)).map((memo, at) => ({
      shieldId: String(Math.max(first, 1) + at),
      memo,
      blockNumber: String(FIRST_BLOCK),
      transactionHash: TX_HASH,
    })),
  });
};

const bundleReply = (bundles: ReadonlyArray<Bag>, ghostAddress: string): Response => {
  const bag = bundles.find((known) => known.ghostAddress === ghostAddress);
  return bag === undefined
    ? Response.json({ error: "NotFound", message: "no bundle" }, { status: 404 })
    : Response.json({ ghostAddress, keyBundle: bag.keyBundle });
};

export type IndexerFailure = (path: string) => boolean;

const noIndexerFailure: IndexerFailure = () => false;

export const indexerFetch =
  (
    pool: FakePool,
    bundles: ReadonlyArray<Bag> = [],
    fails: IndexerFailure = noIndexerFailure,
  ): Fetch =>
  async (input) => {
    const url = new URL(String(input));
    if (fails(url.pathname)) {
      return Response.json({ error: "Unavailable", message: "lagging" }, { status: 503 });
    }
    if (url.pathname === SHIELD_MEMOS_PATH) {
      return shieldMemosReply(pool, url.searchParams.get("from") ?? "1");
    }
    if (url.pathname.startsWith(BUNDLE_PATH)) {
      return bundleReply(bundles, url.pathname.slice(BUNDLE_PATH.length));
    }
    const from = Number(url.searchParams.get("from") ?? "0");
    const leaves = pool.leaves();
    return Response.json({
      from,
      noteCount: leaves.length,
      root: `0x${rootOf(leaves)}`,
      next: null,
      notes: leaves.slice(from).map((leaf, at) => wireNote(leaf, from + at)),
    });
  };

export type NodeReply = { readonly status: number; readonly body: unknown } | "down";

export type NodeCall = {
  readonly method: string;
  readonly path: string;
  readonly body: string | undefined;
};

export type FakeNode = (request: NodeCall) => NodeReply;

export type NodeRequest = NodeCall & { readonly node: number };

export const nodeFetches = (
  nodes: ReadonlyArray<FakeNode>,
  onRequest: (request: NodeRequest) => void,
) =>
  nodes.map((node, index): Fetch => async (input, init) => {
    const url = new URL(String(input));
    const request = {
      method: init?.method ?? "GET",
      path: url.pathname,
      body: typeof init?.body === "string" ? init.body : undefined,
    };
    onRequest({ node: index + 1, ...request });
    const reply = node(request);
    return reply === "down"
      ? Promise.reject(new TypeError("fetch failed: connection refused"))
      : Response.json(reply.body, { status: reply.status });
  });

export const networkFeeNode =
  (fee: bigint = NETWORK_FEE): FakeNode =>
  (request) =>
    request.path === "/network-fee"
      ? { status: 200, body: { networkFee: fee.toString() } }
      : { status: 404, body: { error: "NotFound", message: "no route" } };

const testChain: GhostChain = {
  ...xLayerTestnet,
  contracts: {
    multicall3: xLayerTestnet.contracts.multicall3,
    ghostPool: { address: POOL, blockCreated: Number(FIRST_BLOCK) },
    ghostDirectory: { address: DIRECTORY, blockCreated: Number(FIRST_BLOCK) },
  },
};

export type TestClock = {
  readonly now: () => number;
  readonly sleep: (ms: number) => Promise<void>;
};

export const testClock = (start = 1_800_000_000_000): TestClock => {
  let now = start;
  return {
    now: () => now,
    sleep: async (ms) => {
      now += ms;
    },
  };
};

export type TestClientOptions = {
  readonly nodes?: ReadonlyArray<FakeNode>;
  readonly onRequest?: (request: NodeRequest) => void;
  readonly clock?: TestClock;
  readonly bundles?: ReadonlyArray<Bag>;
  readonly rpcFails?: RpcFailure;
  readonly indexerFails?: IndexerFailure;
};

export const counterRandom = () => {
  let next = 0;
  return (length: number): Uint8Array => {
    next += 1;
    return Uint8Array.from({ length }, (_, at) => (next * 53 + at) % 256);
  };
};

export const testClient = (
  pool: FakePool,
  options: Readonly<TestClientOptions> = {},
): GhostClient => {
  const nodes = options.nodes ?? [networkFeeNode(), networkFeeNode(), networkFeeNode()];
  const fetches = nodeFetches(nodes, options.onRequest ?? (() => undefined));
  const clock = options.clock ?? testClock();
  const bundles = options.bundles ?? [];
  return createGhostClient({
    chain: testChain,
    transport: rpcOf(pool, bundles, options.rpcFails).transport,
    indexer: http(INDEXER_URL, { fetch: indexerFetch(pool, bundles, options.indexerFails) }),
    verifiers: fallback(
      fetches.map((fetch, at) => http(NODE_URLS[at] ?? "https://node.example", { fetch })),
    ),
    now: clock.now,
    sleep: clock.sleep,
    randomBytes: counterRandom(),
  });
};

export const rejectionOf = <Value>(run: () => Promise<Value>): Promise<GhostBagsError> =>
  run().then(
    () => expect.fail("the action should reject"),
    (error: unknown) =>
      isGhostBagsError(error) ? error : expect.fail(`not a Ghost Bags error: ${String(error)}`),
  );

export const readySend = (plan: SendPlan): ReadySendPlan =>
  plan.status === "ready" ? plan : expect.fail("the send plan has merges first");
