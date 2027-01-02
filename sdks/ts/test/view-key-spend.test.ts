import { decodeViewKey } from "@ghostbags/crypto";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import { prepareSend, prepareUnshield, provePrivateSend, scanBag } from "../src/actions/index.ts";
import { exportViewKey, openBag } from "../src/index.ts";
import type { SendPlan, UnshieldPlan } from "../src/actions/index.ts";
import type { Bag, BagState, TransferProof } from "../src/index.ts";
import {
  fakePool,
  loadTestCrypto,
  rejectionOf,
  shieldLeaf,
  testClient,
  TOKEN,
} from "./fake-network.ts";
import type { FakePool } from "./fake-network.ts";

let owner: Bag;
let pool: FakePool;
let state: BagState;

beforeAll(async () => {
  await loadTestCrypto();
  owner = openBag(new Uint8Array(32).fill(0x03));
  pool = fakePool([shieldLeaf(owner, 1, 50_000n), shieldLeaf(owner, 2, 20_000n)]);
  state = await scanBag(testClient(pool), { bag: owner });
});

const bagsFromViewKey = (): ReadonlyArray<Bag> => {
  const viewKey = decodeViewKey(exportViewKey(owner, state)).unwrap();
  const digests = [viewKey.owner, ...viewKey.notes.map((note) => note.nullifier.slice(2))];
  return digests.map((digest) => ({
    account: 0,
    seed: new Uint8Array(32),
    spendingKey: digest,
    owner: viewKey.owner,
    selfChannel: viewKey.selfChannel,
    keyBundle: owner.keyBundle,
    ghostAddress: owner.ghostAddress,
  }));
};

type SpendAttempt = () => Promise<SendPlan | UnshieldPlan | TransferProof>;

const RECIPIENT = "0x00000000000000000000000000000000000f4e5d";

const unshield = (bag: Bag, amount: bigint): Promise<UnshieldPlan> =>
  prepareUnshield(testClient(pool), { bag, state, token: TOKEN, amount, recipient: RECIPIENT });

const spendAttempts = (bag: Bag): ReadonlyArray<SpendAttempt> => [
  () =>
    prepareSend(testClient(pool), { bag, state, to: owner.ghostAddress, token: TOKEN, amount: 1n }),
  () => unshield(bag, 1n),
  () => unshield(bag, 60_000n),
  () =>
    provePrivateSend(testClient(pool), {
      bag,
      inputs: [],
      outputs: [],
      asset: 1,
      fee: 0n,
      memos: [new Uint8Array(101), new Uint8Array(101)],
    }),
];

describe("a View key cannot spend", () => {
  it("has no spending key: a Bag made from any digest in it cannot prepare a send or unshield or make a proof, also when the unshield needs a merge", async () => {
    const attempts = bagsFromViewKey().flatMap(spendAttempts);

    const errors = await Promise.all(attempts.map((attempt) => rejectionOf(attempt)));

    expect(errors.length).toBe(12);
    expect(new Set(errors.map((error) => error._tag))).toStrictEqual(
      new Set(["NoSpendingKeyError"]),
    );
  });

  it("lets the real Bag prepare the same send", async () => {
    const plan = await prepareSend(testClient(pool), {
      bag: owner,
      state,
      to: owner.ghostAddress,
      token: TOKEN,
      amount: 1n,
    });

    expect(plan.status).toBe("ready");
    expect(plan.status === "ready" ? plan.inputs : []).toHaveLength(1);
  });

  it("lets the real Bag plan the merge that the same large unshield needs", async () => {
    const plan = await unshield(owner, 60_000n);

    expect(plan.status).toBe("merge-first");
    expect(plan.merges).toHaveLength(1);
  });
});
