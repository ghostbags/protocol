import { mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { bytesToHex, keccak256 } from "viem";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import { readProof } from "../src/shell/proof-source.ts";

const SCRATCH = join(import.meta.dirname, "..", ".vitest", "proof-source");
const PROOF = Uint8Array.from({ length: 4096 }, (_, at) => (at * 7) % 256);
const PROOF_HASH = keccak256(PROOF);

describe("readProof", () => {
  const requested: Array<string> = [];
  const server = createServer((request, response) => {
    requested.push(request.url ?? "");
    if (request.url === `/archive/proof/${PROOF_HASH}`) {
      response.writeHead(200, { "content-type": "application/octet-stream" });
      response.end(PROOF);
      return;
    }
    response.writeHead(404);
    response.end();
  });
  let archive = "";

  beforeAll(async () => {
    const port = await new Promise<number>((resolve) => {
      server.listen(0, "127.0.0.1", () => {
        const address = server.address();
        resolve(typeof address === "object" && address !== null ? address.port : 0);
      });
    });
    archive = `http://127.0.0.1:${port}/archive/`;
    mkdirSync(SCRATCH, { recursive: true });
  });

  afterAll(() => {
    server.close();
  });

  it("gets the proof from GET /proof/{hash} of the archive", async () => {
    const proof = await readProof({ kind: "archive", url: archive }, PROOF_HASH);

    expect(proof.isOk() && proof.value).toEqual(PROOF);
    expect(requested).toContain(`/archive/proof/${PROOF_HASH}`);
  });

  it("fails when the archive does not have the proof", async () => {
    const proof = await readProof({ kind: "archive", url: archive }, keccak256("0x01"));

    expect(proof.isErr() && proof.error._tag).toBe("ProofNotReadError");
  });

  it("reads a proof file of raw bytes", async () => {
    const path = join(SCRATCH, "proof.bin");
    writeFileSync(path, PROOF);

    const proof = await readProof({ kind: "file", path }, PROOF_HASH);

    expect(proof.isOk() && proof.value).toEqual(PROOF);
  });

  it("reads a proof file of 0x and hex", async () => {
    const path = join(SCRATCH, "proof.hex");
    writeFileSync(path, `${bytesToHex(PROOF)}\n`);

    const proof = await readProof({ kind: "file", path }, PROOF_HASH);

    expect(proof.isOk() && proof.value).toEqual(PROOF);
  });

  it("fails for a missing file", async () => {
    const proof = await readProof({ kind: "file", path: join(SCRATCH, "none.bin") }, PROOF_HASH);

    expect(proof.isErr() && proof.error._tag).toBe("ProofNotReadError");
  });
});
