import {
  isHandshakeMemo,
  isTaggedMemo,
  noteTree,
  noteTreeRoot,
  openChannelNote,
} from "@ghostbags/crypto";
import { noteCommitment } from "@orbinum/crypto";
import { hexToBytes } from "viem";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import { prepareSend, scanBag } from "../src/actions/index.ts";
import type { ReadySendPlan, SendPlan } from "../src/actions/index.ts";
import { bagBalance, openBag } from "../src/index.ts";
import type { Bag, BagState } from "../src/index.ts";
import {
  fakePool,
  loadTestCrypto,
  networkFeeNode,
  NETWORK_FEE,
  OTHER_TOKEN,
  readySend,
  rejectionOf,
  shieldLeaf,
  testClient,
  TOKEN,
} from "./fake-network.ts";
import type { FakePool, NodeRequest } from "./fake-network.ts";

let sender: Bag;
let receiver: Bag;

beforeAll(async () => {
  await loadTestCrypto();
  sender = openBag(new Uint8Array(32).fill(0x03));
  receiver = openBag(new Uint8Array(32).fill(0x7f));
});

const poolWith = (values: ReadonlyArray<bigint>): FakePool =>
  fakePool(values.map((value, at) => shieldLeaf(sender, at + 1, value)));

const scanned = (pool: FakePool): Promise<BagState> => scanBag(testClient(pool), { bag: sender });

const selfSend = async (pool: FakePool, amount: bigint): Promise<SendPlan> =>
  prepareSend(testClient(pool), {
    bag: sender,
    state: await scanned(pool),
    to: sender.ghostAddress,
    token: TOKEN,
    amount,
  });

const readySelfSend = async (pool: FakePool, amount: bigint): Promise<ReadySendPlan> =>
  readySend(await selfSend(pool, amount));

const land = (pool: FakePool, plan: ReadySendPlan): void => {
  pool.commit(
    plan.outputs.map((output, at) => ({
      commitment: noteCommitment(
        output.value.toString(),
        plan.asset,
        output.owner,
        output.blinding,
      ),
      memo: plan.memos[at] ?? expect.fail("a send has 2 memos"),
    })),
    plan.inputs.map((input) => input.note.nullifier),
  );
};

const payReceiver = async (
  pool: FakePool,
  state: BagState,
  amount: bigint,
): Promise<ReadySendPlan> =>
  readySend(
    await prepareSend(testClient(pool, { bundles: [receiver] }), {
      bag: sender,
      state,
      to: receiver.ghostAddress,
      token: TOKEN,
      amount,
    }),
  );

describe("prepareSend", () => {
  it("spends the smallest note that holds the amount and the Network fee of the nodes", async () => {
    const pool = poolWith([50_000n, 20_000n, 90_000n]);

    const plan = await readySelfSend(pool, 18_000n);

    expect(plan.status).toBe("ready");
    expect(plan.fees).toStrictEqual({ network: NETWORK_FEE, merges: 0n });
    expect(plan.merges).toStrictEqual([]);
    expect(plan.total).toBe(20_000n);
    expect(plan.inputs.map((input) => [input.note.leafIndex, input.note.value])).toStrictEqual([
      [1, 20_000n],
    ]);
    expect(plan.change).toBe(0n);
    expect(plan.outputs.map((output) => output.value)).toStrictEqual([18_000n, 0n]);
  });

  it("gives the Merkle path of each spent note in the note tree of the Pool", async () => {
    const pool = poolWith([50_000n, 20_000n]);

    const plan = await readySelfSend(pool, 30_000n);

    const root = noteTreeRoot(noteTree(pool.leaves().map((leaf) => leaf.commitment)).unwrap());
    expect(plan.root).toBe(`0x${root.unwrap()}`);
    expect(plan.inputs).toHaveLength(1);
    expect(plan.inputs[0]?.path).toHaveLength(20);
  });

  it("spends 2 notes when no single note is large enough", async () => {
    const pool = poolWith([10_000n, 30_000n, 25_000n, 40_000n]);

    const plan = await readySelfSend(pool, 50_000n);

    expect(plan.inputs.map((input) => input.note.value)).toStrictEqual([25_000n, 30_000n]);
    expect(plan.change).toBe(3000n);
  });

  it("makes a payment note and a change note that the owners open from the memos", async () => {
    const pool = poolWith([50_000n]);

    const plan = await payReceiver(pool, await scanned(pool), 30_000n);

    const [payment, change] = plan.outputs;
    expect(payment.owner).toBe(receiver.owner);
    expect(change.owner).toBe(sender.owner);
    const opened = openChannelNote({
      owner: sender.owner,
      channel: sender.selfChannel,
      messageNumber: 2,
      memo: hexToBytes(plan.memos[1]),
      commitment: noteCommitment("18000", 1, sender.owner, change.blinding),
    }).unwrap();
    expect(opened).toStrictEqual({
      status: "opened",
      note: { value: 18_000n, asset: 1, blinding: change.blinding },
    });
    expect(plan.state.channels.self.nextMessage).toBe(3);
  });

  it("pays another Bag with a handshake memo first and a tagged memo in the same channel next", async () => {
    const pool = poolWith([50_000n, 40_000n]);
    const client = testClient(pool, { bundles: [receiver] });

    const first = await payReceiver(pool, await scanned(pool), 10_000n);
    land(pool, first);
    const afterFirst = await scanBag(client, { bag: sender, state: first.state });
    const second = await payReceiver(pool, afterFirst, 5000n);
    land(pool, second);

    expect(isHandshakeMemo(hexToBytes(first.memos[0]))).toBe(true);
    expect(isTaggedMemo(hexToBytes(second.memos[0]))).toBe(true);
    expect(afterFirst.channels.outbound).toMatchObject([
      { status: "open", receiver: receiver.owner, nextMessage: 1 },
    ]);
    expect(second.state.channels.outbound).toMatchObject([
      { status: "open", receiver: receiver.owner, nextMessage: 2 },
    ]);
    const received = await scanBag(client, { bag: receiver });
    expect(received.notes.map((note) => [note.value, note.messageNumber])).toStrictEqual([
      [10_000n, 0],
      [5000n, 1],
    ]);
    expect(bagBalance(received, TOKEN)).toBe(15_000n);
  });

  it("takes the Network fee from the next node when the first node is down", async () => {
    const pool = poolWith([50_000n]);
    const requests: Array<NodeRequest> = [];
    const client = testClient(pool, {
      nodes: [() => "down", networkFeeNode(2500n), networkFeeNode()],
      onRequest: (request) => requests.push(request),
    });

    const plan = await prepareSend(client, {
      bag: sender,
      state: await scanBag(client, { bag: sender }),
      to: sender.ghostAddress,
      token: TOKEN,
      amount: 1000n,
    });

    expect(plan.fees.network).toBe(2500n);
    expect(requests.map((request) => request.node)).toStrictEqual([1, 2]);
  });

  it("rejects with an InsufficientBalanceError when the Bag does not hold the amount and the fee", async () => {
    const pool = poolWith([10_000n, 5000n]);

    const error = await rejectionOf(() => selfSend(pool, 13_500n));

    expect(error).toMatchObject({
      _tag: "InsufficientBalanceError",
      token: TOKEN,
      required: 15_500n,
      available: 15_000n,
    });
  });

  it("rejects with an InsufficientBalanceError for a token that the Bag has no notes of", async () => {
    const pool = poolWith([10_000n]);
    const client = testClient(pool);

    const error = await rejectionOf(async () =>
      prepareSend(client, {
        bag: sender,
        state: await scanBag(client, { bag: sender }),
        to: sender.ghostAddress,
        token: OTHER_TOKEN,
        amount: 1n,
      }),
    );

    expect(error).toMatchObject({ _tag: "InsufficientBalanceError", available: 0n });
  });

  it("plans a merge first and shows its fee when the balance is enough but 2 notes are not", async () => {
    const pool = poolWith([10_000n, 20_000n, 15_000n]);

    const plan = await selfSend(pool, 40_000n);

    expect(plan.status).toBe("merge-first");
    expect(plan.merges.map((merge) => [merge.inputs, merge.value, merge.fee])).toMatchObject([
      [
        [
          { source: "note", note: { value: 20_000n } },
          { source: "note", note: { value: 15_000n } },
        ],
        33_000n,
        NETWORK_FEE,
      ],
    ]);
    expect(plan.fees).toStrictEqual({ network: NETWORK_FEE, merges: NETWORK_FEE });
    expect(plan.total).toBe(44_000n);
    expect(plan.change).toBe(1000n);
    expect(plan.outputs.map((output) => output.value)).toStrictEqual([40_000n, 1000n]);
    expect(plan.status === "merge-first" ? plan.spends : []).toMatchObject([
      { source: "merge", merge: 0 },
      { source: "note", note: { value: 10_000n } },
    ]);
  });

  it("rejects with an InsufficientBalanceError with the merge fees when the merges leave too little", async () => {
    const pool = poolWith([10_000n, 20_000n, 15_000n]);

    const error = await rejectionOf(() => selfSend(pool, 42_000n));

    expect(error).toMatchObject({
      _tag: "InsufficientBalanceError",
      required: 46_000n,
      available: 45_000n,
    });
  });

  it("rejects with an InvalidSendAmountError for an amount of 0", async () => {
    const pool = poolWith([10_000n]);

    const error = await rejectionOf(() => selfSend(pool, 0n));

    expect(error).toMatchObject({ _tag: "InvalidSendAmountError", amount: 0n });
  });

  it("rejects with a BundleNotFoundError for a Bag that registered no key bundle", async () => {
    const pool = poolWith([10_000n]);

    const error = await rejectionOf(async () =>
      prepareSend(testClient(pool), {
        bag: sender,
        state: await scanned(pool),
        to: receiver.ghostAddress,
        token: TOKEN,
        amount: 1000n,
      }),
    );

    expect(error).toMatchObject({
      _tag: "BundleNotFoundError",
      ghostAddress: receiver.ghostAddress,
    });
  });

  it("does not change the Bag state that it gets", async () => {
    const pool = poolWith([50_000n]);
    const state = await scanned(pool);
    const copy = structuredClone(state);

    await prepareSend(testClient(pool), {
      bag: sender,
      state,
      to: sender.ghostAddress,
      token: TOKEN,
      amount: 1000n,
    });

    expect(state).toStrictEqual(copy);
  });
});
