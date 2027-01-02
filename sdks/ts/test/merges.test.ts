import {
  isTransferStatement,
  isUnshieldStatement,
  verifyTransferProof,
  verifyUnshield,
} from "@ghostbags/crypto";
import type { TransferStatement, UnshieldStatement } from "@ghostbags/crypto";
import { encodeEventTopics, getAddress, hexToBytes, keccak256 } from "viem";
import type { Hex } from "viem";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import { prepareSend, prepareUnshield, scanBag, submitUnshield } from "../src/actions/index.ts";
import type { PlanStep, UnshieldStatus } from "../src/actions/index.ts";
import { xLayerTestnet } from "../src/chains/index.ts";
import { ghostPoolAbi } from "../src/contracts/ghost-pool-abi.ts";
import { bagBalance, openBag } from "../src/index.ts";
import type { Bag } from "../src/index.ts";
import {
  fakePool,
  loadTestCrypto,
  NETWORK_FEE,
  networkFeeNode,
  POOL,
  rejectionOf,
  rootOf,
  shieldLeaf,
  testClient,
  testClock,
  TOKEN,
} from "./fake-network.ts";
import type { FakeNode, FakePool, NodeCall, NodeReply, RpcFailure } from "./fake-network.ts";

const RECIPIENT = getAddress("0x00000000000000000000000000000000000f4e5d");

let bag: Bag;

beforeAll(async () => {
  await loadTestCrypto();
  bag = openBag(new Uint8Array(32).fill(0x03));
});

type Posted =
  | {
      readonly kind: "send";
      readonly statement: TransferStatement;
      readonly memos: ReadonlyArray<Hex>;
    }
  | {
      readonly kind: "unshield";
      readonly statement: UnshieldStatement;
      readonly changeMemo: Hex;
    };

type Verify = { readonly proofHash: Hex; readonly posted: Posted };

const isHex = (value: unknown): value is Hex => typeof value === "string" && value.startsWith("0x");

const hexList = (value: unknown): ReadonlyArray<Hex> =>
  Array.isArray(value) && value.every(isHex) ? value : [];

const bare = (hex: string): string => (hex.startsWith("0x") ? hex.slice(2) : hex).toLowerCase();

const verified = (body: string | undefined): Verify | undefined => {
  const parsed: unknown = JSON.parse(body ?? "null");
  if (
    typeof parsed !== "object" ||
    parsed === null ||
    !("proof" in parsed) ||
    !isHex(parsed.proof) ||
    !("statement" in parsed)
  ) {
    return undefined;
  }
  const proof = hexToBytes(parsed.proof);
  const proofHash = keccak256(parsed.proof);
  if (isUnshieldStatement(parsed.statement)) {
    const changeMemo =
      "changeMemo" in parsed && isHex(parsed.changeMemo) ? parsed.changeMemo : "0x";
    const checked = verifyUnshield({
      chainId: BigInt(xLayerTestnet.id),
      pool: POOL,
      appId: 0n,
      maxAppFeeBps: 0,
      token: TOKEN,
      changeMemo: hexToBytes(changeMemo),
      statement: parsed.statement,
      proof,
    });
    return checked.isOk()
      ? { proofHash, posted: { kind: "unshield", statement: parsed.statement, changeMemo } }
      : undefined;
  }
  if (isTransferStatement(parsed.statement)) {
    const memos = "memos" in parsed ? hexList(parsed.memos) : [];
    return verifyTransferProof(parsed.statement, proof).isOk()
      ? { proofHash, posted: { kind: "send", statement: parsed.statement, memos } }
      : undefined;
  }
  return undefined;
};

const rootsOf = (posted: Posted): ReadonlyArray<string> =>
  posted.kind === "send" ? posted.statement.roots : [posted.statement.root];

type Committee = {
  readonly node: FakeNode;
  readonly kinds: () => ReadonlyArray<Posted["kind"]>;
};

const landOn = (pool: FakePool, posted: Posted): void => {
  if (posted.kind === "send") {
    pool.commit(
      posted.statement.commitments.map((commitment, at) => ({
        commitment,
        memo: posted.memos[at] ?? "0x",
      })),
      posted.statement.nullifiers.map((nullifier): Hex => `0x${nullifier}`),
    );
    return;
  }
  const amount = BigInt(posted.statement.amount);
  const { changeCommitment } = posted.statement;
  pool.unshield({
    nullifier: `0x${posted.statement.nullifier}`,
    change:
      changeCommitment === null
        ? undefined
        : { commitment: changeCommitment, memo: posted.changeMemo },
    recipient: RECIPIENT,
    token: TOKEN,
    amount,
    netAmount: amount - amount / 1000n,
  });
};

const landingCommittee = (pool: FakePool): Committee => {
  const known = new Map<string, Posted>();
  const landed = new Set<string>();
  const kinds: Array<Posted["kind"]> = [];
  const reply = (proofHash: string, status: "signed" | "landed"): NodeReply => ({
    status: 200,
    body: {
      proofHash,
      status,
      result: { fields: { kind: "transact", nonce: String(kinds.length) } },
    },
  });
  const verify = (call: NodeCall): NodeReply => {
    const checked = verified(call.body);
    if (checked === undefined) {
      return {
        status: 422,
        body: { error: "InvalidProof", message: "The proof does not verify." },
      };
    }
    if (!rootsOf(checked.posted).every((root) => bare(root) === rootOf(pool.leaves()))) {
      return {
        status: 409,
        body: { error: "UnknownRoot", message: "The root is not the current root." },
      };
    }
    known.set(checked.proofHash, checked.posted);
    kinds.push(checked.posted.kind);
    return reply(checked.proofHash, "signed");
  };
  const status = (proofHash: string): NodeReply => {
    const posted = known.get(proofHash);
    if (posted === undefined) {
      return { status: 404, body: { error: "UnknownProof", message: "unknown" } };
    }
    if (!landed.has(proofHash)) {
      landed.add(proofHash);
      landOn(pool, posted);
    }
    return reply(proofHash, "landed");
  };
  return {
    kinds: () => kinds,
    node: (call) => {
      if (call.method === "POST" && call.path === "/verify") {
        return verify(call);
      }
      if (call.path.startsWith("/status/")) {
        return status(call.path.slice("/status/".length));
      }
      return networkFeeNode()(call);
    },
  };
};

const SHIELD_QUEUED_TOPIC = encodeEventTopics({ abi: ghostPoolAbi, eventName: "ShieldQueued" })[0];

const isShieldQueuedRead = (call: Parameters<RpcFailure>[0]): boolean => {
  const [filter]: ReadonlyArray<unknown> = Array.isArray(call.params) ? call.params : [];
  return (
    call.method === "eth_getLogs" &&
    typeof filter === "object" &&
    filter !== null &&
    "topics" in filter &&
    Array.isArray(filter.topics) &&
    filter.topics[0] === SHIELD_QUEUED_TOPIC
  );
};

const shieldedPool = (values: ReadonlyArray<bigint>): FakePool =>
  fakePool(values.map((value, at) => shieldLeaf(bag, at + 1, value)));

const clientWith = (pool: FakePool, committee: Committee, rpcFails?: RpcFailure) =>
  testClient(pool, {
    nodes: [committee.node, committee.node, committee.node],
    clock: testClock(),
    ...(rpcFails === undefined ? null : { rpcFails }),
  });

const unshieldPlan = async (
  pool: FakePool,
  committee: Committee,
  amount: bigint,
  rpcFails?: RpcFailure,
) => {
  const client = clientWith(pool, committee, rpcFails);
  const plan = await prepareUnshield(client, {
    bag,
    state: await scanBag(client, { bag }),
    token: TOKEN,
    amount,
    recipient: RECIPIENT,
  });
  return { client, plan };
};

describe("an unshield with merges", () => {
  it("unshields 40 from notes of 10, 20 and 15 after 2 merges that land one after the other", async () => {
    const pool = shieldedPool([10_000_000n, 20_000_000n, 15_000_000n]);
    const committee = landingCommittee(pool);
    const { client, plan } = await unshieldPlan(pool, committee, 40_000_000n);
    const steps: Array<PlanStep> = [];
    const statuses: Array<UnshieldStatus["status"]> = [];

    const landed = await submitUnshield(client, {
      ...plan,
      onStep: (step) => steps.push(step),
      onStatus: (status) => statuses.push(status.status),
    });

    expect(committee.kinds()).toStrictEqual(["send", "send", "unshield"]);
    expect(steps).toStrictEqual([
      { step: 0, steps: 3, action: "merge" },
      { step: 1, steps: 3, action: "merge" },
      { step: 2, steps: 3, action: "unshield" },
    ]);
    expect(statuses.filter((status) => status === "proving")).toHaveLength(3);
    const [firstMerge, secondMerge] = pool.logs();
    expect(landed.merges.map((merge) => merge.transactionHash)).toStrictEqual([
      firstMerge?.transactionHash,
      secondMerge?.transactionHash,
    ]);
    expect(landed.transactionHash).toBe(pool.unshields()[0]?.transactionHash);
    expect(pool.unshields()).toMatchObject([{ recipient: RECIPIENT, amount: 40_000_000n }]);
    const after = await scanBag(client, { bag, state: plan.state });
    expect(bagBalance(after, TOKEN)).toBe(45_000_000n - 40_000_000n - 3n * NETWORK_FEE);
  }, 60_000);

  it("reads the chain again when a read fails for a short time between 2 merges", async () => {
    const pool = shieldedPool([10_000_000n, 20_000_000n, 15_000_000n]);
    const committee = landingCommittee(pool);
    let failures = 0;
    const laggingRpc: RpcFailure = (call) => {
      if (isShieldQueuedRead(call) && pool.logs().length === 1 && failures < 12) {
        failures += 1;
        return true;
      }
      return false;
    };
    const { client, plan } = await unshieldPlan(pool, committee, 40_000_000n, laggingRpc);

    const landed = await submitUnshield(client, plan);

    expect(failures).toBe(12);
    expect(committee.kinds()).toStrictEqual(["send", "send", "unshield"]);
    expect(landed.merges).toHaveLength(2);
  }, 60_000);

  it("makes no merge when one note is large enough", async () => {
    const pool = shieldedPool([10_000_000n, 50_000_000n, 15_000_000n]);
    const committee = landingCommittee(pool);
    const { client, plan } = await unshieldPlan(pool, committee, 40_000_000n);

    const landed = await submitUnshield(client, plan);

    expect(plan.merges).toStrictEqual([]);
    expect(landed.merges).toStrictEqual([]);
    expect(committee.kinds()).toStrictEqual(["unshield"]);
  }, 30_000);

  it("stops at the merge that the nodes refuse, and does not unshield", async () => {
    const pool = shieldedPool([10_000_000n, 20_000_000n, 15_000_000n]);
    const committee = landingCommittee(pool);
    const refusing: Committee = {
      kinds: committee.kinds,
      node: (call) =>
        call.method === "POST" && committee.kinds().length === 1
          ? { status: 409, body: { error: "NullifierSpent", message: "spent" } }
          : committee.node(call),
    };
    const { client, plan } = await unshieldPlan(pool, refusing, 40_000_000n);

    const error = await rejectionOf(() => submitUnshield(client, plan));

    expect(error).toMatchObject({ _tag: "SendRejectedError", code: "NullifierSpent" });
    expect(committee.kinds()).toStrictEqual(["send"]);
    expect(pool.unshields()).toStrictEqual([]);
  }, 30_000);
});

describe("a send with merges", () => {
  it("makes no merge when 2 notes are large enough", async () => {
    const pool = shieldedPool([10_000_000n, 20_000_000n, 15_000_000n]);
    const client = clientWith(pool, landingCommittee(pool));

    const plan = await prepareSend(client, {
      bag,
      state: await scanBag(client, { bag }),
      to: bag.ghostAddress,
      token: TOKEN,
      amount: 30_000_000n,
    });

    expect(plan.status).toBe("ready");
    expect(plan.merges).toStrictEqual([]);
  });
});
