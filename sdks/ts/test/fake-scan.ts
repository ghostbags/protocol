import { noteTree, noteTreeRoot, sealShieldNote } from "@ghostbags/crypto";
import type { MemoNote } from "@ghostbags/crypto";
import { noteCommitment } from "@orbinum/crypto";
import { decodeFunctionData, encodeFunctionResult, getAddress, parseAbi } from "viem";
import type { Hex } from "viem";
import { expect } from "vite-plus/test";
import { scanBag } from "../src/actions/index.ts";
import { planPaymentMemos } from "../src/memos/plan-payment-memos.ts";
import { xLayerTestnet } from "../src/chains/index.ts";
import type { GhostChain } from "../src/chains/index.ts";
import { createGhostClient, custom, http, isGhostBagsError, openBag } from "../src/index.ts";
import type { Bag, BagState, Fetch, GhostBagsError, ServiceTransport } from "../src/index.ts";

export const POOL = "0x00000000000000000000000000000000000000b0";
export const SETTINGS = "0x00000000000000000000000000000000000000c0";
export const TOKEN_A = getAddress("0x00000000000000000000000000000000000000a1");
export const TOKEN_B = getAddress("0x00000000000000000000000000000000000000a2");
export const INDEXER = "https://indexer.example";
export const TX_HASH: Hex = `0x${"ab".repeat(32)}`;
export const BLINDING = "07000000".repeat(12);

export const chainAbi = parseAbi([
  "function isRecentRoot(bytes root) view returns (bool)",
  "function nullifierSpent(bytes nullifier) view returns (bool)",
  "function settings() view returns (address)",
  "function tokens() view returns (address[])",
  "function assetOf(address token) view returns (uint32)",
]);

export type Leaf = { readonly commitment: string; readonly memo: Hex };

export type ChainView = {
  readonly recentRoots: ReadonlyArray<string>;
  readonly spent?: ReadonlyArray<string>;
  readonly spentReadFails?: boolean;
};

export type RpcCall = { readonly method: string; readonly params?: unknown };

export const bag = (fill: number): Bag => openBag(new Uint8Array(32).fill(fill));

export const shieldLeaf = (owner: Bag, messageNumber: number, value: bigint, asset = 1): Leaf => {
  const sealed = sealShieldNote({ bag: owner, asset, value, messageNumber, blinding: BLINDING });
  return sealed.match({
    ok: (note) => ({ commitment: note.commitment, memo: note.memo }),
    err: (error) => expect.fail(error.message),
  });
};

export const rootOf = (leaves: ReadonlyArray<Leaf>): string =>
  noteTree(leaves.map((leaf) => leaf.commitment))
    .andThen(noteTreeRoot)
    .match({ ok: (root) => root, err: (error) => expect.fail(error.message) });

export const callData = (params: unknown): Hex => {
  const list: ReadonlyArray<unknown> = Array.isArray(params) ? params : [];
  const call = list[0];
  return typeof call === "object" &&
    call !== null &&
    "data" in call &&
    typeof call.data === "string"
    ? `0x${call.data.slice(2)}`
    : expect.fail("eth_call without data");
};

export const answerCall = (view: ChainView, data: Hex): Hex => {
  const call = decodeFunctionData({ abi: chainAbi, data });
  switch (call.functionName) {
    case "isRecentRoot":
      return encodeFunctionResult({
        abi: chainAbi,
        functionName: "isRecentRoot",
        result: view.recentRoots.includes(call.args[0].slice(2)),
      });
    case "nullifierSpent":
      return encodeFunctionResult({
        abi: chainAbi,
        functionName: "nullifierSpent",
        result: (view.spent ?? []).includes(call.args[0].slice(2)),
      });
    case "settings":
      return encodeFunctionResult({ abi: chainAbi, functionName: "settings", result: SETTINGS });
    case "tokens":
      return encodeFunctionResult({
        abi: chainAbi,
        functionName: "tokens",
        result: [TOKEN_A, TOKEN_B],
      });
    case "assetOf":
      return encodeFunctionResult({
        abi: chainAbi,
        functionName: "assetOf",
        result: call.args[0] === TOKEN_A ? 1 : 2,
      });
    default: {
      const unreachable: never = call;
      return unreachable;
    }
  }
};

export const executionReverted = (): Error =>
  Object.assign(new Error("execution reverted"), { code: 3 });

export const chainWithPool: GhostChain = {
  ...xLayerTestnet,
  contracts: { multicall3: xLayerTestnet.contracts.multicall3, ghostPool: { address: POOL } },
};

export const clientWith = (view: ChainView, indexer: ServiceTransport | undefined) => {
  const calls: Array<string> = [];
  const request = ({ method, params }: RpcCall): Promise<Hex> => {
    if (method !== "eth_call") {
      return Promise.reject(new Error(`unexpected ${method}`));
    }
    const data = callData(params);
    const name = decodeFunctionData({ abi: chainAbi, data }).functionName;
    calls.push(name);
    return name === "nullifierSpent" && view.spentReadFails === true
      ? Promise.reject(executionReverted())
      : Promise.resolve(answerCall(view, data));
  };
  return {
    calls,
    client: createGhostClient({
      chain: chainWithPool,
      transport: custom({ request }),
      ...(indexer === undefined ? null : { indexer }),
    }),
  };
};

export const wireNote = (leaf: Leaf, leafIndex: number) => ({
  leafIndex,
  commitment: `0x${leaf.commitment}`,
  memo: leaf.memo,
  blockNumber: String(100 + leafIndex),
  transactionHash: TX_HASH,
});

export type IndexerOptions = {
  readonly pageSize?: number;
  readonly root?: string;
  readonly status?: number;
};

export const indexerOf = (leaves: ReadonlyArray<Leaf>, options: IndexerOptions = {}) => {
  const paths: Array<string> = [];
  const pageSize = options.pageSize ?? 1000;
  const fetch: Fetch = async (input) => {
    const url = new URL(String(input));
    paths.push(`${url.pathname}${url.search}`);
    const from = Number(url.searchParams.get("from") ?? "0");
    const end = Math.min(from + pageSize, leaves.length);
    const page = {
      from,
      noteCount: leaves.length,
      root: `0x${options.root ?? rootOf(leaves)}`,
      next: end < leaves.length ? end : null,
      notes: leaves.slice(from, end).map((leaf, at) => wireNote(leaf, from + at)),
    };
    return Response.json(page, { status: options.status ?? 200 });
  };
  return { paths, indexer: http(INDEXER, { fetch }) };
};

export const rejectionOf = <Value>(run: () => Promise<Value>): Promise<GhostBagsError> =>
  run().then(
    () => expect.fail("the action should reject"),
    (error: unknown) =>
      isGhostBagsError(error) ? error : expect.fail(`not a Ghost Bags error: ${String(error)}`),
  );

export const scanOnce = async (
  owner: Bag,
  leaves: ReadonlyArray<Leaf>,
  view: Partial<ChainView> = {},
  state?: BagState,
): Promise<BagState> => {
  const { indexer } = indexerOf(leaves);
  const { client } = clientWith({ recentRoots: [rootOf(leaves)], ...view }, indexer);
  return scanBag(client, state === undefined ? { bag: owner } : { bag: owner, state });
};

export const payment = (value: bigint, fill: number): MemoNote => ({
  value,
  asset: 1,
  blinding: `${fill.toString(16).padStart(2, "0")}000000`.repeat(12),
});

export const leafAt = (leaves: ReadonlyArray<Leaf>, index: number): Leaf =>
  leaves[index] ?? expect.fail(`no leaf ${index}`);

export type Send = { readonly leaves: readonly [Leaf, Leaf]; readonly state: BagState };

export const send = (
  sender: Bag,
  state: BagState,
  receiver: Bag,
  paid: MemoNote,
  change: MemoNote,
): Send =>
  planPaymentMemos({
    bag: sender,
    state,
    receiver: { ghostAddress: receiver.ghostAddress, keyBundle: receiver.keyBundle },
    payment: paid,
    change,
    queuedSelfTags: [],
  }).match({
    ok: (plan) => {
      const [paymentOutput, changeOutput] = plan.outputs;
      const leafOf = (output: typeof paymentOutput, memo: Uint8Array): Leaf => ({
        commitment: noteCommitment(output.value.toString(), 1, output.owner, output.blinding),
        memo: `0x${Buffer.from(memo).toString("hex")}`,
      });
      return {
        leaves: [leafOf(paymentOutput, plan.memos[0]), leafOf(changeOutput, plan.memos[1])],
        state: plan.state,
      };
    },
    err: (error) => expect.fail(error.message),
  });

export type Payments = {
  readonly sender: Bag;
  readonly receiver: Bag;
  readonly leaves: ReadonlyArray<Leaf>;
  readonly senderState: BagState;
};

export const twoPayments = async (): Promise<Payments> => {
  const [sender, receiver] = [bag(0x41), bag(0x42)];
  const shield = shieldLeaf(sender, 1, 100_000n);
  const shielded = await scanOnce(sender, [shield]);
  const first = send(sender, shielded, receiver, payment(30_000n, 0x0c), payment(68_000n, 0x0d));
  const afterFirst = await scanOnce(sender, [shield, ...first.leaves], {}, first.state);
  const second = send(sender, afterFirst, receiver, payment(20_000n, 0x0e), payment(46_000n, 0x0f));
  return {
    sender,
    receiver,
    leaves: [shield, ...first.leaves, ...second.leaves],
    senderState: second.state,
  };
};
