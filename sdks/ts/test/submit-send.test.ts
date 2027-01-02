import { keccak256 } from "viem";
import type { Hex } from "viem";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import { prepareSend, scanBag, submitSend } from "../src/actions/index.ts";
import type { PlanStep, ReadySendPlan, SendStatus } from "../src/actions/index.ts";
import { bagBalance, openBag } from "../src/index.ts";
import type { Bag } from "../src/index.ts";
import {
  fakePool,
  loadTestCrypto,
  NETWORK_FEE,
  networkFeeNode,
  readySend,
  rejectionOf,
  shieldLeaf,
  testClient,
  testClock,
  TOKEN,
} from "./fake-network.ts";
import type { FakeNode, FakePool, NodeCall, NodeReply, NodeRequest } from "./fake-network.ts";

let sender: Bag;

beforeAll(async () => {
  await loadTestCrypto();
  sender = openBag(new Uint8Array(32).fill(0x03));
});

type Proof = {
  readonly proofHash: Hex;
  readonly commitments: ReadonlyArray<string>;
  readonly nullifiers: ReadonlyArray<string>;
  readonly memos: ReadonlyArray<Hex>;
};

const stringsOf = (value: unknown): ReadonlyArray<string> =>
  Array.isArray(value) && value.every((item) => typeof item === "string") ? value : [];

const proofOf = (body: string | undefined): Proof => {
  const parsed: unknown = JSON.parse(body ?? "{}");
  if (
    typeof parsed !== "object" ||
    parsed === null ||
    !("proof" in parsed) ||
    typeof parsed.proof !== "string" ||
    !("statement" in parsed) ||
    typeof parsed.statement !== "object" ||
    parsed.statement === null ||
    !("commitments" in parsed.statement) ||
    !("nullifiers" in parsed.statement) ||
    !("memos" in parsed)
  ) {
    return expect.fail("the node got a body that is not a verify request");
  }
  return {
    proofHash: keccak256(`0x${parsed.proof.slice(2)}`),
    commitments: stringsOf(parsed.statement.commitments),
    nullifiers: stringsOf(parsed.statement.nullifiers),
    memos: stringsOf(parsed.memos).map((memo): Hex => `0x${memo.slice(2)}`),
  };
};

type Outcome = "lands" | "stays-signed" | "rejected" | "forgets-once" | "busy-once";

type Committee = {
  readonly node: (up: boolean) => FakeNode;
  readonly proofs: () => number;
};

const signedBody = (proofHash: Hex, status: string, nonce: bigint) => ({
  proofHash,
  status,
  result: { fields: { kind: "transact", nonce: nonce.toString() } },
});

const committee = (pool: FakePool, outcome: Outcome): Committee => {
  const known = new Map<string, Proof>();
  let forgotten = false;
  const landed = new Set<string>();
  const nonce = 7n;
  const land = (proof: Proof): void => {
    if (!landed.has(proof.proofHash)) {
      landed.add(proof.proofHash);
      pool.commit(
        proof.commitments.map((commitment, at) => ({
          commitment,
          memo: proof.memos[at] ?? "0x",
        })),
        proof.nullifiers.map((nullifier): Hex => `0x${nullifier}`),
      );
    }
  };
  let busy = outcome === "busy-once";
  const verify = (call: NodeCall): NodeReply => {
    const proof = proofOf(call.body);
    known.set(proof.proofHash, proof);
    if (busy) {
      busy = false;
      return {
        status: 200,
        body: {
          proofHash: proof.proofHash,
          status: "rejected",
          error: "PreviousResultNotLanded",
          message: "The Leader waits for an earlier result to land.",
        },
      };
    }
    return outcome === "rejected"
      ? {
          status: 409,
          body: { error: "NullifierSpent", message: "The proof spends a note that is spent." },
        }
      : { status: 200, body: signedBody(proof.proofHash, "signed", nonce) };
  };
  const status = (proofHash: string): NodeReply => {
    const proof = known.get(proofHash);
    if (proof === undefined || (outcome === "forgets-once" && !forgotten)) {
      forgotten = true;
      known.delete(proofHash);
      return { status: 404, body: { error: "UnknownProof", message: "unknown" } };
    }
    if (outcome === "stays-signed") {
      return { status: 200, body: signedBody(proof.proofHash, "signed", nonce) };
    }
    land(proof);
    return { status: 200, body: signedBody(proof.proofHash, "landed", nonce) };
  };
  return {
    proofs: () => known.size,
    node: (up) => (call) => {
      if (!up) {
        return "down";
      }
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

type Run = {
  readonly pool: FakePool;
  readonly requests: ReadonlyArray<NodeRequest>;
  readonly statuses: Array<SendStatus>;
  readonly client: ReturnType<typeof testClient>;
  readonly plan: ReadySendPlan;
};

const prepared = async (
  pool: FakePool,
  nodes: readonly [FakeNode, FakeNode, FakeNode],
): Promise<Run> => {
  const requests: Array<NodeRequest> = [];
  const client = testClient(pool, {
    nodes,
    onRequest: (request) => requests.push(request),
    clock: testClock(),
  });
  const state = await scanBag(client, { bag: sender });
  const plan = readySend(
    await prepareSend(client, {
      bag: sender,
      state,
      to: sender.ghostAddress,
      token: TOKEN,
      amount: 30_000n,
    }),
  );
  return { pool, requests, statuses: [], client, plan };
};

const posts = (run: Pick<Run, "requests">): ReadonlyArray<NodeRequest> =>
  run.requests.filter((request) => request.method === "POST" && request.path === "/verify");

const shielded = (): FakePool => fakePool([shieldLeaf(sender, 1, 50_000n)]);

describe("submitSend", () => {
  it("proves the send, gives each status and returns when the result is in a block", async () => {
    const pool = shielded();
    const nodes = committee(pool, "lands");
    const run = await prepared(pool, [nodes.node(true), nodes.node(true), nodes.node(true)]);

    const sent = await submitSend(run.client, {
      ...run.plan,
      onStatus: (status) => run.statuses.push(status),
    });

    const [log] = pool.logs();
    expect(sent.transactionHash).toBe(log?.transactionHash);
    expect(sent.blockNumber).toBe(log?.blockNumber);
    expect(sent.nonce).toBe(7n);
    expect(run.statuses).toStrictEqual([
      { status: "proving" },
      { status: "signed", proofHash: sent.proofHash },
      { status: "landed", proofHash: sent.proofHash },
    ]);
    expect(posts(run).map((request) => request.node)).toStrictEqual([1]);
  });

  it("sends the same proof to the next node when a node is down, with no new proof", async () => {
    const pool = shielded();
    const nodes = committee(pool, "lands");
    const run = await prepared(pool, [nodes.node(false), nodes.node(false), nodes.node(true)]);

    const sent = await submitSend(run.client, {
      ...run.plan,
      onStatus: (status) => run.statuses.push(status),
    });

    const sentProofs = posts(run);
    expect(sentProofs.map((request) => request.node)).toStrictEqual([1, 2, 3]);
    expect(new Set(sentProofs.map((request) => request.body)).size).toBe(1);
    expect(run.statuses.filter((status) => status.status === "proving")).toHaveLength(1);
    expect(nodes.proofs()).toBe(1);
    expect(sent.transactionHash).toBe(pool.logs()[0]?.transactionHash);
  });

  it("sends the same proof again when the Leader does not know it", async () => {
    const pool = shielded();
    const nodes = committee(pool, "forgets-once");
    const run = await prepared(pool, [nodes.node(true), nodes.node(true), nodes.node(true)]);

    const sent = await submitSend(run.client, run.plan);

    const sentProofs = posts(run);
    expect(sentProofs).toHaveLength(2);
    expect(sentProofs[0]?.body).toBe(sentProofs[1]?.body);
    expect(sent.transactionHash).toBe(pool.logs()[0]?.transactionHash);
  });

  it("sends the same proof again when the Leader is busy with an earlier result", async () => {
    const pool = shielded();
    const nodes = committee(pool, "busy-once");
    const run = await prepared(pool, [nodes.node(true), nodes.node(true), nodes.node(true)]);

    const sent = await submitSend(run.client, run.plan);

    const sentProofs = posts(run);
    expect(sentProofs).toHaveLength(2);
    expect(sentProofs[0]?.body).toBe(sentProofs[1]?.body);
    expect(sent.transactionHash).toBe(pool.logs()[0]?.transactionHash);
  });

  it("rejects with a SendRejectedError when the nodes refuse the proof", async () => {
    const pool = shielded();
    const nodes = committee(pool, "rejected");
    const run = await prepared(pool, [nodes.node(true), nodes.node(true), nodes.node(true)]);

    const error = await rejectionOf(() => submitSend(run.client, run.plan));

    expect(error).toMatchObject({ _tag: "SendRejectedError", code: "NullifierSpent" });
    expect(posts(run)).toHaveLength(1);
  });

  it("rejects with a SendNotLandedError when the result does not land, and the notes stay spendable", async () => {
    const pool = shielded();
    const reverting = committee(pool, "stays-signed");
    const run = await prepared(pool, [
      reverting.node(true),
      reverting.node(true),
      reverting.node(true),
    ]);

    const error = await rejectionOf(() =>
      submitSend(run.client, { ...run.plan, timeoutMs: 10_000 }),
    );

    expect(error).toMatchObject({
      _tag: "SendNotLandedError",
      status: "signed",
      timeoutMs: 10_000,
    });
    const after = await scanBag(run.client, { bag: sender, state: run.plan.state });
    expect(after.notes.map((note) => note.spent)).toStrictEqual([false]);
    expect(bagBalance(after, TOKEN)).toBe(50_000n);
    const working = committee(pool, "lands");
    const retry = await prepared(pool, [
      working.node(true),
      working.node(true),
      working.node(true),
    ]);
    expect(retry.plan.inputs.map((input) => input.note.nullifier)).toStrictEqual(
      run.plan.inputs.map((input) => input.note.nullifier),
    );
    const sent = await submitSend(retry.client, retry.plan);
    expect(sent.transactionHash).toBe(pool.logs()[0]?.transactionHash);
  });

  it("lands the merge first and then the send, and gives each step", async () => {
    const pool = fakePool(
      [10_000n, 20_000n, 15_000n].map((value, at) => shieldLeaf(sender, at + 1, value)),
    );
    const nodes = committee(pool, "lands");
    const client = testClient(pool, {
      nodes: [nodes.node(true), nodes.node(true), nodes.node(true)],
      clock: testClock(),
    });
    const plan = await prepareSend(client, {
      bag: sender,
      state: await scanBag(client, { bag: sender }),
      to: sender.ghostAddress,
      token: TOKEN,
      amount: 40_000n,
    });
    const steps: Array<PlanStep> = [];

    const sent = await submitSend(client, { ...plan, onStep: (step) => steps.push(step) });

    expect(steps).toStrictEqual([
      { step: 0, steps: 2, action: "merge" },
      { step: 1, steps: 2, action: "send" },
    ]);
    const [mergeLog, sendLog] = pool.logs();
    expect(pool.logs()).toHaveLength(2);
    expect(sent.merges.map((merge) => merge.transactionHash)).toStrictEqual([
      mergeLog?.transactionHash,
    ]);
    expect(sent.transactionHash).toBe(sendLog?.transactionHash);
    const after = await scanBag(client, { bag: sender, state: plan.state });
    expect(
      after.notes.filter((note) => !note.spent && note.value > 0n).map((note) => note.value),
    ).toStrictEqual([40_000n, 1000n]);
    expect(bagBalance(after, TOKEN)).toBe(45_000n - 2n * NETWORK_FEE);
  });

  it("rejects with a VerifierUnavailableError when no node takes the proof", async () => {
    const pool = shielded();
    const nodes = committee(pool, "lands");
    const run = await prepared(pool, [networkFeeNode(), () => "down", () => "down"]);

    const error = await rejectionOf(() => submitSend(run.client, run.plan));

    expect(error._tag).toBe("VerifierUnavailableError");
    expect(nodes.proofs()).toBe(0);
  });
});
