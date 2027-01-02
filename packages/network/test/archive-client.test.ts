import type { SignedResultFields } from "@ghostbags/crypto";
import { Hono } from "hono";
import type { Hex } from "viem";
import { keccak256 } from "viem";
import { afterEach, beforeAll, describe, expect, it } from "vite-plus/test";
import {
  archiveSignedProofs,
  loadCryptoLibrary,
  readArchiveUrl,
  serveApp,
  transactRequest,
} from "../src/index.ts";
import type {
  ArchiveOutcome,
  CommitteeResult,
  ResultRequest,
  RunningService,
} from "../src/index.ts";
import { digestOf, signDigest, TEST_COMMITTEE } from "./archive-uploads.ts";
import { TEST_NODES } from "./committee-keys.ts";
import { makePrivateSends, NETWORK_FEE } from "./private-sends.ts";
import { resultFields } from "./result-fields.ts";

const running: Array<RunningService> = [];

afterEach(async () => {
  await Promise.all(running.splice(0).map((service) => service.close()));
});

let verifyInput: ResultRequest = { kind: "transact", input: null };
let PROOF: Hex = "0x";

beforeAll(async () => {
  (await loadCryptoLibrary()).unwrap();
  const send = makePrivateSends([NETWORK_FEE]).requests[0] ?? expect.fail("no send");
  verifyInput = transactRequest(send);
  PROOF = send.proof;
}, 60_000);

const signedResult = (fields: SignedResultFields): CommitteeResult => {
  const digest = digestOf(fields);
  return {
    fields,
    digest,
    signatures: [
      { nodeId: 1, nonce: fields.nonce, digest, signature: signDigest(TEST_NODES[0], digest) },
      { nodeId: 2, nonce: fields.nonce, digest, signature: signDigest(TEST_NODES[1], digest) },
    ],
  };
};

const transactResult = (): CommitteeResult =>
  signedResult(resultFields(3n, { proofHash: keccak256(PROOF) }));

type Archive = { readonly url: string; readonly bodies: () => ReadonlyArray<unknown> };

const archiveAnswering = async (statuses: ReadonlyArray<200 | 403 | 503>): Promise<Archive> => {
  const bodies: Array<unknown> = [];
  const app = new Hono().put("/proof/:proofHash", async (c) => {
    bodies.push(await c.req.json());
    return c.json({}, statuses[bodies.length - 1] ?? 200);
  });
  const served = await serveApp(app, { hostname: "127.0.0.1", port: 0 });
  if (served.isErr()) {
    return expect.fail(served.error.message);
  }
  running.push(served.value);
  return { url: `http://127.0.0.1:${served.value.port}`, bodies: () => bodies };
};

const archiveOnce = (
  url: string,
  kind: "transact" | "commitShields" = "transact",
): Promise<ArchiveOutcome> =>
  new Promise((done) => {
    const onSigned = archiveSignedProofs({
      url,
      committee: TEST_COMMITTEE,
      attempts: 3,
      retryMs: 1,
      timeoutMs: 2000,
      sleep: () => Promise.resolve(),
      onOutcome: done,
    });
    onSigned(
      { kind, input: verifyInput.input },
      kind === "transact" ? transactResult() : signedResult(resultFields(3n, { kind })),
    );
    if (kind === "commitShields") {
      setTimeout(() => done({ status: "failed", proofHash: "0x", reason: "not sent" }), 200);
    }
  });

describe("the archive client of the Leader", () => {
  it("sends the proof with the signed result and the public keys of the signers", async () => {
    const archive = await archiveAnswering([200]);

    const outcome = await archiveOnce(archive.url);

    expect(outcome).toEqual({ status: "archived", proofHash: keccak256(PROOF) });
    expect(archive.bodies()).toHaveLength(1);
    expect(archive.bodies()[0]).toMatchObject({
      proof: PROOF,
      result: {
        fields: { kind: "transact", proofHash: keccak256(PROOF), nonce: "3" },
        signatures: [
          { nodeId: 1, publicKey: TEST_NODES[0].publicKey },
          { nodeId: 2, publicKey: TEST_NODES[1].publicKey },
        ],
      },
    });
  });

  it("tries again when the archive is not available", async () => {
    const archive = await archiveAnswering([503, 503, 200]);

    const outcome = await archiveOnce(archive.url);

    expect(outcome.status).toBe("archived");
    expect(archive.bodies()).toHaveLength(3);
  });

  it("stops after the last attempt", async () => {
    const archive = await archiveAnswering([503, 503, 503, 200]);

    const outcome = await archiveOnce(archive.url);

    expect(outcome).toMatchObject({
      status: "failed",
      reason: "the archive answered with HTTP status 503",
    });
    expect(archive.bodies()).toHaveLength(3);
  });

  it("does not try again when the archive refuses the proof", async () => {
    const archive = await archiveAnswering([403, 200]);

    const outcome = await archiveOnce(archive.url);

    expect(outcome.status).toBe("failed");
    expect(archive.bodies()).toHaveLength(1);
  });

  it("sends nothing for a commitShields result", async () => {
    const archive = await archiveAnswering([200]);

    await archiveOnce(archive.url, "commitShields");

    expect(archive.bodies()).toHaveLength(0);
  });
});

describe("VERIFIER_ARCHIVE_URL", () => {
  it("is optional", () => {
    expect(readArchiveUrl({}).unwrap()).toBeUndefined();
  });

  it("must be an http or https URL", () => {
    const url = readArchiveUrl({ VERIFIER_ARCHIVE_URL: "archive:8080" });

    expect(url.isErr() && url.error.variable).toBe("VERIFIER_ARCHIVE_URL");
  });
});
