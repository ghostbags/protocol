import { resultDigest } from "@ghostbags/crypto";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { hexToBytes, keccak256 } from "viem";
import { afterEach, beforeAll, describe, expect, it, vi } from "vite-plus/test";
import { decodePendingResult, loadCryptoLibrary } from "../src/index.ts";
import type { PendingResult, PrivateSendRequest } from "../src/index.ts";
import { TEST_NODES } from "./committee-keys.ts";
import { fakeTransactChain, makePrivateSends, NETWORK_FEE } from "./private-sends.ts";
import type { PrivateSends } from "./private-sends.ts";
import { getStatus, postRaw, postVerify, startVerifyCommittee, stopNodes } from "./verify-nodes.ts";
import type { Reply } from "./verify-nodes.ts";

let sends: PrivateSends = { tree: { size: 0, levels: [] }, leaves: [], root: "0x", requests: [] };
let stranger: PrivateSendRequest | undefined;

beforeAll(async () => {
  (await loadCryptoLibrary()).unwrap();
  sends = makePrivateSends([NETWORK_FEE, NETWORK_FEE, 1000n, NETWORK_FEE]);
  stranger = makePrivateSends([NETWORK_FEE, NETWORK_FEE, NETWORK_FEE, NETWORK_FEE, NETWORK_FEE])
    .requests[4];
}, 60_000);

afterEach(async () => {
  await stopNodes();
  vi.restoreAllMocks();
});

const send = (at: number): PrivateSendRequest =>
  sends.requests[at] ?? expect.fail(`No send ${at}.`);

const entry = (body: unknown, name: string): ReadonlyArray<unknown> =>
  typeof body === "object" && body !== null
    ? Object.entries(body).flatMap(([key, value]: readonly [string, unknown]) =>
        key === name ? [value] : [],
      )
    : [];

const field = (body: unknown, name: string): string | undefined =>
  entry(body, name).find((value): value is string => typeof value === "string");

const resultOf = (reply: Reply): PendingResult =>
  decodePendingResult(entry(reply.body, "result")[0]).match({
    ok: (result) => result,
    err: (error) => expect.fail(`${error.message} ${JSON.stringify(reply.body).slice(0, 300)}`),
  });

const checkCommitteeResult = (result: PendingResult, request: PrivateSendRequest): void => {
  expect(result.fields.kind).toBe("transact");
  expect(result.fields.proofHash).toBe(keccak256(request.proof));
  expect(result.digest).toBe(resultDigest(result.fields).unwrap());
  expect(result.signatures.map((signed) => signed.nodeId)).toEqual([1, 2, 3]);
  for (const signed of result.signatures) {
    const node = TEST_NODES[signed.nodeId - 1] ?? expect.fail("No node.");
    expect(signed.publicKey).toBe(node.publicKey);
    expect(
      ml_dsa65.verify(
        hexToBytes(signed.signature),
        hexToBytes(result.digest),
        hexToBytes(node.publicKey),
      ),
    ).toBe(true);
  }
};

const isDone = (reply: Reply): boolean =>
  reply.status === 200 &&
  (field(reply.body, "status") === "signed" || field(reply.body, "status") === "landed");

describe("POST /verify", () => {
  it("gives a private send back with the signatures of all 3 nodes", async () => {
    const fake = fakeTransactChain(sends);
    const committee = await startVerifyCommittee(fake);
    const reply = await postVerify(committee.urls[0], send(0));
    expect(isDone(reply)).toBe(true);
    checkCommitteeResult(resultOf(reply), send(0));
    expect(resultOf(reply).fields.oldRoot).toBe(sends.root);
    expect(fake.view().nonce).toBe(1n);
  }, 30_000);

  it("lets each node check the STARK proof itself", async () => {
    const committee = await startVerifyCommittee(fakeTransactChain(sends));
    await postVerify(committee.urls[0], send(0));
    expect(committee.starks.map((stark) => stark.calls())).toEqual([1, 1, 1]);
  }, 30_000);

  it("gives the same result when the same proof goes to node 2 after node 1", async () => {
    const committee = await startVerifyCommittee(fakeTransactChain(sends));
    const first = await postVerify(committee.urls[0], send(0));
    const again = await postVerify(committee.urls[1], send(0));
    expect(isDone(again)).toBe(true);
    expect(resultOf(again)).toEqual(resultOf(first));
  }, 30_000);

  it("forwards a proof from node 2 to the Leader and gives the same result as node 1", async () => {
    const fake = fakeTransactChain(sends);
    const committee = await startVerifyCommittee(fake);
    const viaNode2 = await postVerify(committee.urls[1], send(1));
    expect(isDone(viaNode2)).toBe(true);
    checkCommitteeResult(resultOf(viaNode2), send(1));
    const viaNode1 = await postVerify(committee.urls[0], send(1));
    const viaNode3 = await postVerify(committee.urls[2], send(1));
    expect(resultOf(viaNode1)).toEqual(resultOf(viaNode2));
    expect(resultOf(viaNode3)).toEqual(resultOf(viaNode2));
    expect(fake.view().nonce).toBe(1n);
    expect(committee.starks.map((stark) => stark.calls())).toEqual([1, 1, 1]);
  }, 30_000);

  it("orders 2 proofs under 2 nonces, each on the root after the one before", async () => {
    const fake = fakeTransactChain(sends);
    const committee = await startVerifyCommittee(fake);
    const first = resultOf(await postVerify(committee.urls[0], send(0)));
    const second = resultOf(await postVerify(committee.urls[2], send(1)));
    expect(second.fields.nonce).toBe(first.fields.nonce + 1n);
    expect(second.fields.oldRoot).toBe(first.fields.newRoot);
  }, 30_000);
});

const refusedOnEveryNode = async (
  prepare: (fake: ReturnType<typeof fakeTransactChain>) => void,
  request: PrivateSendRequest,
  status: number,
  error: string,
): Promise<void> => {
  const fake = fakeTransactChain(sends);
  prepare(fake);
  const committee = await startVerifyCommittee(fake);
  for (const url of committee.urls) {
    const reply = await postVerify(url, request);
    expect(reply.status).toBe(status);
    expect(field(reply.body, "error")).toBe(error);
  }
  expect(committee.starks.map((stark) => stark.calls())).toEqual([0, 0, 0]);
  expect(fake.view().nonce).toBe(0n);
};

describe("the cheap checks of POST /verify", () => {
  it("refuses a spent nullifier before the STARK check", async () => {
    await refusedOnEveryNode(
      (fake) => fake.spend(`0x${send(3).statement.nullifiers[0]}`),
      send(3),
      409,
      "NullifierSpent",
    );
  }, 30_000);

  it("refuses an unknown root before the STARK check", async () => {
    await refusedOnEveryNode(
      () => undefined,
      stranger ?? expect.fail("No stranger send."),
      422,
      "UnknownRoot",
    );
  }, 30_000);

  it("refuses a fee below the Network fee before the STARK check", async () => {
    await refusedOnEveryNode(() => undefined, send(2), 422, "FeeTooLow");
  }, 30_000);

  it("refuses a body that is not a verify request", async () => {
    const committee = await startVerifyCommittee(fakeTransactChain(sends));
    const reply = await postRaw(committee.urls[0], JSON.stringify({ proof: "0x12" }));
    expect(reply.status).toBe(400);
    expect(field(reply.body, "error")).toBe("BadRequest");
  }, 30_000);

  it("refuses a body larger than the limit", async () => {
    const committee = await startVerifyCommittee(fakeTransactChain(sends), {
      VERIFIER_MAX_PROOF_BYTES: "1000",
    });
    const reply = await postVerify(committee.urls[0], send(0));
    expect(reply.status).toBe(413);
    expect(field(reply.body, "error")).toBe("TooLarge");
  }, 30_000);

  it("refuses forward headers that are not a signature of another node", async () => {
    const committee = await startVerifyCommittee(fakeTransactChain(sends));
    const reply = await postVerify(committee.urls[0], send(0), {
      "x-ghostbags-forwarded-by": "2",
      "x-ghostbags-forward-signature": `0x${"ab".repeat(3309)}`,
    });
    expect(reply.status).toBe(403);
    expect(field(reply.body, "error")).toBe("BadForwardSignature");
  }, 30_000);
});

describe("the rate limit of POST /verify", () => {
  it("refuses a fast sender from one address and still takes others", async () => {
    const committee = await startVerifyCommittee(fakeTransactChain(sends), {
      CLIENT_IP_HEADER: "x-client-ip",
      VERIFIER_RATE_LIMIT: "3",
    });
    const fast = { "x-client-ip": "198.51.100.7" };
    const replies: Array<Reply> = [];
    for (let at = 0; at < 4; at += 1) {
      replies.push(await postRaw(committee.urls[1], "{}", fast));
    }
    expect(replies.map((reply) => reply.status)).toEqual([400, 400, 400, 429]);
    expect(field(replies[3]?.body, "error")).toBe("RateLimited");
    const other = await postRaw(committee.urls[1], "{}", { "x-client-ip": "198.51.100.8" });
    expect(other.status).toBe(400);
  }, 30_000);

  it("counts forward headers with a bad signature against the address that sends them", async () => {
    const committee = await startVerifyCommittee(fakeTransactChain(sends), {
      CLIENT_IP_HEADER: "x-client-ip",
      VERIFIER_RATE_LIMIT: "2",
    });
    const forged = {
      "x-client-ip": "198.51.100.9",
      "x-ghostbags-forwarded-by": "2",
      "x-ghostbags-forward-signature": `0x${"ab".repeat(3309)}`,
    };
    const replies = [
      await postVerify(committee.urls[0], send(0), forged),
      await postRaw(committee.urls[0], "{}", forged),
      await postVerify(committee.urls[0], send(0), forged),
    ];
    expect(replies.map((reply) => reply.status)).toEqual([403, 400, 429]);
  }, 30_000);

  it("does not count proofs that node 2 forwards against the address of node 2", async () => {
    const committee = await startVerifyCommittee(fakeTransactChain(sends), {
      CLIENT_IP_HEADER: "x-client-ip",
      VERIFIER_RATE_LIMIT: "1",
    });
    const first = await postVerify(committee.urls[1], send(0), { "x-client-ip": "198.51.100.1" });
    const second = await postVerify(committee.urls[1], send(1), { "x-client-ip": "198.51.100.2" });
    expect([isDone(first), isDone(second)]).toEqual([true, true]);
  }, 30_000);
});

describe("GET /status/{proofHash}", () => {
  it("shows the state of a proof on every node", async () => {
    const committee = await startVerifyCommittee(fakeTransactChain(sends));
    const verified = await postVerify(committee.urls[0], send(0));
    const proofHash = keccak256(send(0).proof);
    for (const url of committee.urls) {
      const reply = await getStatus(url, proofHash);
      expect(reply.status).toBe(200);
      expect(field(reply.body, "proofHash")).toBe(proofHash);
      expect(field(reply.body, "status")).toBe("landed");
      expect(resultOf(reply)).toEqual(resultOf(verified));
    }
  }, 30_000);

  it("gives 404 for a proof that the Leader does not know", async () => {
    const committee = await startVerifyCommittee(fakeTransactChain(sends));
    const reply = await getStatus(committee.urls[2], `0x${"12".repeat(32)}`);
    expect(reply.status).toBe(404);
    expect(field(reply.body, "error")).toBe("UnknownProof");
  }, 30_000);

  it("gives 400 for a value that is not a proof hash", async () => {
    const committee = await startVerifyCommittee(fakeTransactChain(sends));
    const reply = await getStatus(committee.urls[0], "0x12");
    expect(reply.status).toBe(400);
    expect(field(reply.body, "error")).toBe("InvalidProofHash");
  }, 30_000);
});

describe("GET /network-fee", () => {
  it("gives the Network fee of the node on every node", async () => {
    const committee = await startVerifyCommittee(fakeTransactChain(sends), {
      VERIFIER_NETWORK_FEE: "2500",
    });
    for (const url of committee.urls) {
      const response = await fetch(`${url}/network-fee`);
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ networkFee: "2500" });
    }
  }, 30_000);
});
