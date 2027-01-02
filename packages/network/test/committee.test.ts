import { resultDigest } from "@ghostbags/crypto";
import { Result } from "better-result";
import type { Hex } from "viem";
import { hexToBytes } from "viem";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { verify } from "xlayer-pqc/ml-dsa";
import { ResultNotLandedError } from "../src/index.ts";
import type { CommitteeResult, NodeId, ResultServices } from "../src/index.ts";
import { TEST_NODES } from "./committee-keys.ts";
import {
  answering,
  committed,
  hanging,
  startCommittee,
  stopAll,
  stopped,
} from "./committee-nodes.ts";
import { fakePool, fieldsFor, GENESIS, valueRequest } from "./fake-pool.ts";

afterEach(stopAll);

const digestOf = (value: string): Hex => {
  const digest = resultDigest(fieldsFor(GENESIS, value));
  return digest.isOk() ? digest.value : expect.fail(digest.error.message);
};

const signersOf = (result: CommitteeResult): ReadonlyArray<NodeId> =>
  result.signatures.map((signature) => signature.nodeId);

const allValid = (result: CommitteeResult): boolean =>
  result.signatures.every((signed) =>
    verify(
      hexToBytes(TEST_NODES[signed.nodeId - 1]?.publicKey ?? "0x"),
      hexToBytes(result.digest),
      hexToBytes(signed.signature),
    ),
  );

const notYet: ResultServices["land"] = (result) =>
  Promise.resolve(
    Result.err(new ResultNotLandedError({ nonce: result.fields.nonce, message: "not yet" })),
  );

describe("the Leader and its co-signers", () => {
  it("produce a result with 3 signatures when all 3 nodes run", async () => {
    const { leader } = await startCommittee();
    const result = await committed(leader, "shield-1");
    expect(result.digest).toBe(digestOf("shield-1"));
    expect(result.fields).toEqual(fieldsFor(GENESIS, "shield-1"));
    expect(signersOf(result)).toEqual([1, 2, 3]);
    expect(allValid(result)).toBe(true);
  });

  it.each([2, 3] as const)("still get 2 signatures when node %i is stopped", async (down) => {
    const { leader } = await startCommittee({ nodes: { [down]: { url: await stopped() } } });
    const result = await committed(leader, "shield-1");
    expect(signersOf(result)).toEqual([1, down === 2 ? 3 : 2]);
    expect(allValid(result)).toBe(true);
  });

  it("still get 2 signatures when a co-signer does not answer in time", async () => {
    const { leader } = await startCommittee({
      timeoutMs: 300,
      nodes: { 3: { url: await hanging() } },
    });
    const result = await committed(leader, "shield-1");
    expect(signersOf(result)).toEqual([1, 2]);
  });

  it("leave out a co-signer whose signature is not valid", async () => {
    const forged = JSON.stringify({
      nodeId: 3,
      nonce: "0",
      digest: digestOf("shield-1"),
      signature: `0x${"ab".repeat(3309)}`,
    });
    const { leader } = await startCommittee({ nodes: { 3: { url: await answering(forged) } } });
    const result = await committed(leader, "shield-1");
    expect(signersOf(result)).toEqual([1, 2]);
  });

  it("leave out a co-signer that cannot recompute the result", async () => {
    const otherView = fakePool({ root: `0x${"07".repeat(48)}`, nonce: 0n });
    const { leader } = await startCommittee({ nodes: { 3: { build: otherView.build } } });
    const result = await committed(leader, "shield-1");
    expect(signersOf(result)).toEqual([1, 2]);
  });

  it("give no result, and the Leader does not sign, when no co-signer signs", async () => {
    const { leader } = await startCommittee({
      nodes: { 2: { url: await stopped() }, 3: { url: await stopped() } },
    });
    const result = await leader.submit(valueRequest("shield-1"));
    expect(result.isErr() && result.error).toMatchObject({
      _tag: "NotEnoughSignaturesError",
      nonce: 0n,
      refusals: [
        { nodeId: 2, reason: "Unreachable" },
        { nodeId: 3, reason: "Unreachable" },
      ],
    });
    const health = await fetch(`http://127.0.0.1:${leader.port}/health`);
    expect(await health.json()).toMatchObject({ lastNonce: null });
  });

  it("follow the Leader that the config names", async () => {
    const { leader, nodes } = await startCommittee({ leaderId: 2 });
    const result = await committed(leader, "shield-1");
    expect(signersOf(result)).toEqual([1, 2, 3]);
    const fromNode1 = await nodes[1]?.submit(valueRequest("shield-2"));
    expect(fromNode1?.isErr() && fromNode1.error).toMatchObject({
      _tag: "NotLeaderNodeError",
      nodeId: 1,
      leaderId: 2,
    });
  });

  it("handle one result at a time and start the next one only after the last one lands", async () => {
    const pool = fakePool();
    const landings: Array<() => void> = [];
    const land: ResultServices["land"] = (result) =>
      new Promise((done) => {
        landings.push(() => {
          pool.land(result);
          done(Result.ok());
        });
      });
    const { leader } = await startCommittee({ pool, land });
    const first = leader.submit(valueRequest("shield-1"));
    const second = leader.submit(valueRequest("shield-2"));
    await expect.poll(() => landings.length).toBe(1);
    await new Promise((done) => {
      setTimeout(done, 100);
    });
    expect(landings.length).toBe(1);
    landings[0]?.();
    await expect.poll(() => landings.length).toBe(2);
    landings[1]?.();
    const [a, b] = await Promise.all([first, second]);
    expect(a.isOk() && a.value.fields.nonce).toBe(0n);
    expect(b.isOk() && b.value.fields.nonce).toBe(1n);
    expect(b.isOk() && a.isOk() && b.value.fields.oldRoot).toBe(a.isOk() && a.value.fields.newRoot);
  });

  it("land the last result again before the Leader builds the next one", async () => {
    const pool = fakePool();
    let failNext = true;
    const landed: Array<bigint> = [];
    const land: ResultServices["land"] = (result) => {
      if (failNext) {
        failNext = false;
        return Promise.resolve(
          Result.err(new ResultNotLandedError({ nonce: result.fields.nonce, message: "not yet" })),
        );
      }
      landed.push(result.fields.nonce);
      pool.land(result);
      return Promise.resolve(Result.ok());
    };
    const { leader } = await startCommittee({ pool, land });
    const first = await leader.submit(valueRequest("shield-1"));
    expect(first.isErr() && first.error._tag).toBe("ResultNotLandedError");
    const second = await committed(leader, "shield-2");
    expect(landed).toEqual([0n, 1n]);
    expect(second.fields.nonce).toBe(1n);
  });

  it("land, after a restart of the Leader, a result it signed but could not land", async () => {
    const pool = fakePool();
    const { leader, restartLeader } = await startCommittee({ pool, land: notYet });
    const first = await leader.submit(valueRequest("shield-1"));
    expect(first.isErr() && first.error._tag).toBe("ResultNotLandedError");
    const restarted = await restartLeader();
    await expect.poll(() => pool.state().nonce).toBe(1n);
    const second = await committed(restarted, "shield-2");
    expect(second.fields.nonce).toBe(1n);
    expect(second.fields.oldRoot).toBe(fieldsFor(GENESIS, "shield-1").newRoot);
  });
});
