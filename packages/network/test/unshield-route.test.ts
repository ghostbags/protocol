import { decodeUnshieldData, resultDigest } from "@ghostbags/crypto";
import { keccak256 } from "viem";
import { afterEach, beforeAll, describe, expect, it } from "vite-plus/test";
import { decodePendingResult, loadCryptoLibrary } from "../src/index.ts";
import type { PendingResult, UnshieldRequest } from "../src/index.ts";
import { fakeTransactChain, makePrivateSends, NETWORK_FEE } from "./private-sends.ts";
import type { PrivateSends } from "./private-sends.ts";
import { UNSHIELD_RECIPIENT, unshieldFrom } from "./unshields.ts";
import { postVerify, startVerifyCommittee, stopNodes } from "./verify-nodes.ts";
import type { Reply } from "./verify-nodes.ts";

let sends: PrivateSends = { tree: { size: 0, levels: [] }, leaves: [], root: "0x", requests: [] };
let unshield: UnshieldRequest | undefined;

beforeAll(async () => {
  (await loadCryptoLibrary()).unwrap();
  sends = makePrivateSends([NETWORK_FEE]);
  unshield = unshieldFrom(sends.tree, 0);
}, 60_000);

afterEach(async () => {
  await stopNodes();
});

const request = (): UnshieldRequest => unshield ?? expect.fail("No unshield.");

const entry = (body: unknown, name: string): ReadonlyArray<unknown> =>
  typeof body === "object" && body !== null
    ? Object.entries(body).flatMap(([key, value]: readonly [string, unknown]) =>
        key === name ? [value] : [],
      )
    : [];

const errorOf = (reply: Reply): string | undefined =>
  entry(reply.body, "error").find((value): value is string => typeof value === "string");

const resultOf = (reply: Reply): PendingResult =>
  decodePendingResult(entry(reply.body, "result")[0]).match({
    ok: (result) => result,
    err: (error) => expect.fail(`${error.message} ${JSON.stringify(reply.body).slice(0, 300)}`),
  });

describe("POST /verify with an unshield", () => {
  it("gives the unshield back with the signatures of all 3 nodes when it goes to node 2", async () => {
    const fake = fakeTransactChain(sends);
    const committee = await startVerifyCommittee(fake);

    const reply = await postVerify(committee.urls[1], request());

    expect(reply.status).toBe(200);
    const result = resultOf(reply);
    expect(result.fields.kind).toBe("transact");
    expect(result.fields.proofHash).toBe(keccak256(request().proof));
    expect(result.digest).toBe(resultDigest(result.fields).unwrap());
    expect(result.signatures.map((signed) => signed.nodeId)).toEqual([1, 2, 3]);
    expect(decodeUnshieldData(result.fields.publicData).unwrap().recipient).toBe(
      UNSHIELD_RECIPIENT,
    );
    expect(fake.view().nonce).toBe(1n);
    expect(committee.starks.map((stark) => stark.calls())).toEqual([1, 1, 1]);
  }, 30_000);

  it("refuses an App fee above the max App fee of the proof", async () => {
    const fake = fakeTransactChain(sends);
    fake.setAppFee(1n, 31);
    const committee = await startVerifyCommittee(fake);

    const reply = await postVerify(committee.urls[0], request());

    expect(reply.status).toBe(422);
    expect(errorOf(reply)).toBe("AppFeeTooHigh");
    expect(committee.starks.map((stark) => stark.calls())).toEqual([0, 0, 0]);
  }, 30_000);

  it("refuses a recipient that the token does not pay", async () => {
    const fake = fakeTransactChain(sends);
    fake.refuseTransfersTo(UNSHIELD_RECIPIENT);
    const committee = await startVerifyCommittee(fake);

    const reply = await postVerify(committee.urls[2], request());

    expect(reply.status).toBe(422);
    expect(errorOf(reply)).toBe("TokenTransferRefused");
  }, 30_000);
});
