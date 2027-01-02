import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Hex } from "viem";
import { bytesToHex, keccak256 } from "viem";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { createArchiveApp, directoryStore } from "../src/index.ts";
import type { ArchiveAppDeps, ProofStore } from "../src/index.ts";
import { TEST_NODES } from "./committee-keys.ts";
import { putRequest, signedBy, TEST_COMMITTEE, testProof, uploadBody } from "./archive-uploads.ts";

const SCRATCH = join(import.meta.dirname, "..", ".vitest", "archive");
const folders: Array<string> = [];

afterEach(async () => {
  await Promise.all(folders.splice(0).map((folder) => rm(folder, { recursive: true })));
});

const newFolder = async (): Promise<string> => {
  await mkdir(SCRATCH, { recursive: true });
  const folder = await mkdtemp(join(SCRATCH, "copy-"));
  folders.push(folder);
  return folder;
};

const twoCopies = async (): Promise<readonly [ProofStore, ProofStore]> => [
  directoryStore(await newFolder()),
  directoryStore(await newFolder()),
];

const PROOF = testProof(0);
const PROOF_HASH: Hex = keccak256(PROOF);

const archiveApp = (deps: Partial<ArchiveAppDeps> & Pick<ArchiveAppDeps, "copies">) =>
  createArchiveApp({ committee: TEST_COMMITTEE, maxProofBytes: 8192, ...deps });

const stored = async (store: ProofStore, hash: Hex, proof: Uint8Array): Promise<void> => {
  const put = await store.put(hash, proof);
  expect(put.isOk()).toBe(true);
};

const bodyOf = async (response: Readonly<Pick<Response, "arrayBuffer">>): Promise<Hex> =>
  bytesToHex(new Uint8Array(await response.arrayBuffer()));

describe("GET /proof/{hash}", () => {
  it.each([1, 2] as const)("serves a proof that only copy %i holds", async (copy) => {
    const copies = await twoCopies();
    await stored(copies[copy - 1] ?? expect.fail("no copy"), PROOF_HASH, PROOF);
    const app = archiveApp({ copies });

    const response = await app.request(`/proof/${PROOF_HASH}`);

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/octet-stream");
    expect(response.headers.get("x-ghostbags-archive-copy")).toBe(String(copy));
    expect(keccak256(await bodyOf(response))).toBe(PROOF_HASH);
  });

  it("serves the proof from each copy by name with ?copy=", async () => {
    const copies = await twoCopies();
    await Promise.all(copies.map((store) => stored(store, PROOF_HASH, PROOF)));
    const app = archiveApp({ copies });

    const first = await app.request(`/proof/${PROOF_HASH}?copy=1`);
    const second = await app.request(`/proof/${PROOF_HASH}?copy=2`);

    expect(first.headers.get("x-ghostbags-archive-copy")).toBe("1");
    expect(second.headers.get("x-ghostbags-archive-copy")).toBe("2");
    expect(keccak256(await bodyOf(first))).toBe(PROOF_HASH);
    expect(keccak256(await bodyOf(second))).toBe(PROOF_HASH);
  });

  it("does not serve a copy whose bytes do not hash to the proof hash", async () => {
    const copies = await twoCopies();
    await stored(copies[0], PROOF_HASH, PROOF.with(0, 255));
    await stored(copies[1], PROOF_HASH, PROOF);
    const app = archiveApp({ copies });

    const response = await app.request(`/proof/${PROOF_HASH}`);
    const onlyBad = await app.request(`/proof/${PROOF_HASH}?copy=1`);

    expect(response.headers.get("x-ghostbags-archive-copy")).toBe("2");
    expect(keccak256(await bodyOf(response))).toBe(PROOF_HASH);
    expect(onlyBad.status).toBe(503);
    expect(await onlyBad.json()).toMatchObject({ error: "CopiesUnavailable" });
  });

  it("answers 404 for a hash that no copy holds", async () => {
    const app = archiveApp({ copies: await twoCopies() });

    const response = await app.request(`/proof/${PROOF_HASH}`);

    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ error: "ProofNotFound" });
  });

  it.each(["0x1234", PROOF_HASH.slice(2), `${PROOF_HASH}00`, "0x" + "g".repeat(64)])(
    "answers 400 for the bad hash %s",
    async (hash) => {
      const app = archiveApp({ copies: await twoCopies() });

      const response = await app.request(`/proof/${hash}`);

      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ error: "BadProofHash" });
    },
  );

  it.each(["0", "3", "one"])("answers 400 for the copy %s", async (copy) => {
    const app = archiveApp({ copies: await twoCopies() });

    const response = await app.request(`/proof/${PROOF_HASH}?copy=${copy}`);

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: "BadCopy" });
  });

  it("finds a hash written in upper case", async () => {
    const copies = await twoCopies();
    await stored(copies[0], PROOF_HASH, PROOF);
    const app = archiveApp({ copies });

    const response = await app.request(`/proof/0x${PROOF_HASH.slice(2).toUpperCase()}`);

    expect(response.status).toBe(200);
  });
});

type ArchiveApp = Readonly<Pick<ReturnType<typeof archiveApp>, "request">>;

const put = (app: ArchiveApp, hash: Hex, body: unknown) =>
  app.request(`/proof/${hash}`, putRequest(body));

describe("PUT /proof/{hash}", () => {
  it("stores a proof with a signed result in both copies", async () => {
    const copies = await twoCopies();
    const app = archiveApp({ copies });

    const response = await put(app, PROOF_HASH, uploadBody({ proof: PROOF }));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      proofHash: PROOF_HASH,
      copies: [
        { copy: 1, status: "stored" },
        { copy: 2, status: "stored" },
      ],
    });
    for (const copy of [1, 2]) {
      const served = await app.request(`/proof/${PROOF_HASH}?copy=${copy}`);
      expect(keccak256(await bodyOf(served))).toBe(PROOF_HASH);
    }
  });

  it("stores a proof that 2 of the 3 nodes signed", async () => {
    const app = archiveApp({ copies: await twoCopies() });

    const response = await put(
      app,
      PROOF_HASH,
      uploadBody({ proof: PROOF, signers: signedBy([1, 3]) }),
    );

    expect(response.status).toBe(200);
  });

  it("refuses a proof that only 1 node signed", async () => {
    const copies = await twoCopies();
    const app = archiveApp({ copies });

    const response = await put(
      app,
      PROOF_HASH,
      uploadBody({ proof: PROOF, signers: signedBy([2]) }),
    );

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: "NotSignedByCommittee" });
    expect((await app.request(`/proof/${PROOF_HASH}`)).status).toBe(404);
  });

  it("counts 2 signatures of one node as 1", async () => {
    const app = archiveApp({ copies: await twoCopies() });

    const response = await put(
      app,
      PROOF_HASH,
      uploadBody({ proof: PROOF, signers: signedBy([1, 1]) }),
    );

    expect(response.status).toBe(403);
  });

  it("refuses signatures from keys that are not the committee keys", async () => {
    const app = archiveApp({ copies: await twoCopies() });
    const signers = [
      {
        nodeId: 1,
        signer: { ...TEST_NODES[0], seed: TEST_NODES[2].seed, publicKey: TEST_NODES[2].publicKey },
      },
      {
        nodeId: 2,
        signer: { ...TEST_NODES[1], seed: TEST_NODES[2].seed, publicKey: TEST_NODES[2].publicKey },
      },
    ] as const;

    const response = await put(app, PROOF_HASH, uploadBody({ proof: PROOF, signers }));

    expect(response.status).toBe(403);
  });

  it("refuses a result whose signed digest is for other fields", async () => {
    const app = archiveApp({ copies: await twoCopies() });
    const body = uploadBody({ proof: PROOF });
    const changed = {
      ...body,
      result: { ...body.result, fields: { ...body.result.fields, nonce: "8" } },
    };

    const response = await put(app, PROOF_HASH, changed);

    expect(response.status).toBe(403);
  });

  it("refuses proof bytes that do not hash to the hash in the path", async () => {
    const app = archiveApp({ copies: await twoCopies() });
    const other = testProof(1);

    const response = await put(app, PROOF_HASH, uploadBody({ proof: other }));

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: "ProofHashMismatch" });
  });

  it("refuses a signed result with another proof hash", async () => {
    const app = archiveApp({ copies: await twoCopies() });
    const body = uploadBody({ proof: PROOF, fields: { proofHash: keccak256(testProof(1)) } });

    const response = await put(app, PROOF_HASH, body);

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: "ProofHashMismatch" });
  });

  it("refuses a commitShields result, which has no STARK proof", async () => {
    const app = archiveApp({ copies: await twoCopies() });
    const body = uploadBody({ proof: PROOF, fields: { kind: "commitShields" } });

    const response = await put(app, PROOF_HASH, body);

    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ error: "NotTransact" });
  });

  it("refuses a proof larger than the limit", async () => {
    const app = archiveApp({ copies: await twoCopies(), maxProofBytes: 1024 });

    const response = await put(app, PROOF_HASH, uploadBody({ proof: PROOF }));

    expect(response.status).toBe(413);
    expect(await response.json()).toMatchObject({ error: "ProofTooLarge" });
  });

  it.each([{}, { proof: "0x" }, { proof: "nothex", result: {} }, "text"])(
    "refuses the bad body %j",
    async (body) => {
      const app = archiveApp({ copies: await twoCopies() });

      const response = await put(app, PROOF_HASH, body);

      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ error: "BadUpload" });
    },
  );

  it("stores the proof in the copy that works when the other copy fails", async () => {
    const blocked = join(await newFolder(), "a-file");
    await writeFile(blocked, "not a folder");
    const app = archiveApp({
      copies: [directoryStore(blocked), directoryStore(await newFolder())],
    });

    const response = await put(app, PROOF_HASH, uploadBody({ proof: PROOF }));

    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({
      error: "CopiesUnavailable",
      copies: [
        { copy: 1, status: "failed" },
        { copy: 2, status: "stored" },
      ],
    });
    expect(
      (await app.request(`/proof/${PROOF_HASH}`)).headers.get("x-ghostbags-archive-copy"),
    ).toBe("2");
  });
});
