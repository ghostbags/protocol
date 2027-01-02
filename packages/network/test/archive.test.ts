import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import type { Hex } from "viem";
import { bytesToHex, keccak256 } from "viem";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { createArchiveApp, directoryStore } from "../src/index.ts";
import type { ProofStore } from "../src/index.ts";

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

const PROOF = new Uint8Array(4096).map((_, index) => (index * 7) % 256);
const PROOF_HASH: Hex = keccak256(PROOF);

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
    const app = createArchiveApp({ copies });

    const response = await app.request(`/proof/${PROOF_HASH}`);

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/octet-stream");
    expect(response.headers.get("x-ghostbags-archive-copy")).toBe(String(copy));
    expect(keccak256(await bodyOf(response))).toBe(PROOF_HASH);
  });

  it("serves the proof from each copy by name with ?copy=", async () => {
    const copies = await twoCopies();
    await Promise.all(copies.map((store) => stored(store, PROOF_HASH, PROOF)));
    const app = createArchiveApp({ copies });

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
    const app = createArchiveApp({ copies });

    const response = await app.request(`/proof/${PROOF_HASH}`);
    const onlyBad = await app.request(`/proof/${PROOF_HASH}?copy=1`);

    expect(response.headers.get("x-ghostbags-archive-copy")).toBe("2");
    expect(keccak256(await bodyOf(response))).toBe(PROOF_HASH);
    expect(onlyBad.status).toBe(503);
    expect(await onlyBad.json()).toMatchObject({ error: "CopiesUnavailable" });
  });

  it("answers 404 for a hash that no copy holds", async () => {
    const app = createArchiveApp({ copies: await twoCopies() });

    const response = await app.request(`/proof/${PROOF_HASH}`);

    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ error: "ProofNotFound" });
  });

  it.each(["0x1234", PROOF_HASH.slice(2), `${PROOF_HASH}00`, "0x" + "g".repeat(64)])(
    "answers 400 for the bad hash %s",
    async (hash) => {
      const app = createArchiveApp({ copies: await twoCopies() });

      const response = await app.request(`/proof/${hash}`);

      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ error: "BadProofHash" });
    },
  );

  it.each(["0", "3", "one"])("answers 400 for the copy %s", async (copy) => {
    const app = createArchiveApp({ copies: await twoCopies() });

    const response = await app.request(`/proof/${PROOF_HASH}?copy=${copy}`);

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: "BadCopy" });
  });

  it("finds a hash written in upper case", async () => {
    const copies = await twoCopies();
    await stored(copies[0], PROOF_HASH, PROOF);
    const app = createArchiveApp({ copies });

    const response = await app.request(`/proof/0x${PROOF_HASH.slice(2).toUpperCase()}`);

    expect(response.status).toBe(200);
  });
});
